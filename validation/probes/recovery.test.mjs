import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bootRegistration,
  createProbe,
  PARK_AFTER_FAILURES,
} from './session-lifecycle.mjs';

const closed = (code) => ({
  'connection.update': {
    connection: 'close',
    lastDisconnect: { error: { output: { statusCode: code } } },
  },
});

// The longest wait of the first reconnect after an ordinary close (5 to 30 seconds).
const FIRST_RECONNECT_MS = 30000;

// Every reconnect wait at the top (1) or the floor (0) of its jitter window.
const jitter = (t, value) => t.mock.method(Math, 'random', () => value);

// What a pairing WhatsApp accepted leaves in the stored credentials.
const pairedCreds = () => ({
  me: { id: '15550001111:7@s.whatsapp.net', name: 'Synthetic' },
  account: { synthetic: 'accepted' },
});

test('should keep a new session connecting when the old socket emits a delayed logout', async () => {
  const probe = createProbe();
  const old = await probe.connect();
  await probe.service.logoutInstance();
  const current = await probe.connect();
  await current.emit({
    'connection.update': { connection: 'connecting', qr: 'new-qr' },
  });
  await probe.flush();
  await old.emit(closed(401));
  await probe.flush();
  assert.equal(
    probe.service.connectionStatus?.state ??
      probe.service.stateConnection.state,
    'connecting',
  );
  assert.equal(current.closes, 0);
});

test('should ignore stale credential and key writes after replacement', async () => {
  const probe = createProbe();
  const old = await probe.connect();
  await probe.service.logoutInstance();
  await probe.connect();
  await old.emit({ 'creds.update': {} });
  await old.auth.keys.set({ session: { synthetic: { value: 1 } } });
  await probe.flush();
  assert.deepEqual(probe.authWrites, []);
});

test('should coalesce simultaneous connect requests into one socket', async () => {
  const probe = createProbe();
  const [first, second] = await Promise.all([probe.connect(), probe.connect()]);
  assert.equal(first, second);
  assert.equal(probe.sockets.length, 1);
});

test('should preserve auth and reconnect once on the new session restart-required event', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const probe = createProbe();
  await probe.connect();
  await probe.service.logoutInstance();
  const current = await probe.connect();
  current.auth.creds.registered = true;
  current.auth.creds.account = { synthetic: 'accepted' };
  await current.emit({ 'creds.update': {} });
  await current.emit(closed(515));
  await probe.flush();
  t.mock.timers.tick(3000);
  await probe.flush();
  assert.equal(probe.sockets.length, 3);
  assert.equal(probe.authDeleted, 1);
  const restarted = probe.sockets.at(-1);
  assert.deepEqual(restarted.auth.creds, {
    registered: true,
    account: { synthetic: 'accepted' },
  });
  await restarted.emit({ 'connection.update': { connection: 'open' } });
  await probe.flush();
  assert.equal(probe.service.stateConnection.state, 'open');
});

test('should cancel an obsolete reconnect timer when an explicit logout replaces its session', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const probe = createProbe();
  const old = await probe.connect();
  await old.emit(closed(515));
  await probe.flush();
  await probe.service.logoutInstance();
  await probe.connect();
  t.mock.timers.tick(3000);
  await probe.flush();
  assert.equal(probe.sockets.length, 2);
});

test('should perform current-session terminal cleanup exactly once and permit a clean next connect', async () => {
  const probe = createProbe();
  const current = await probe.connect();
  await current.emit({ 'connection.update': { qr: 'current-qr' } });
  await probe.flush();
  await current.emit(closed(401));
  await current.emit(closed(401));
  await probe.flush();
  assert.equal(probe.authDeleted, 1);
  assert.equal(probe.timerCleared, 1);
  assert.equal(probe.service.stateConnection.state, 'close');
  await probe.connect();
  assert.equal(probe.service.isDeleting, false);
  assert.equal(probe.service.stateConnection.state, 'connecting');
});

test('should keep auth and reconnect when a timeout closes a paired session', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const probe = createProbe();
  const current = await probe.connect();
  current.auth.creds.registered = true;
  await current.emit({ 'creds.update': {} });
  await current.emit({ 'connection.update': { connection: 'open' } });
  await current.emit(closed(408));
  await probe.flush();
  t.mock.timers.tick(FIRST_RECONNECT_MS);
  await probe.flush();
  assert.equal(probe.authDeleted, 0);
  assert.equal(probe.sockets.length, 2);
  assert.deepEqual(probe.sockets.at(-1).auth.creds, { registered: true });
});

const closedAt = new Date('2026-12-10T12:00:00.000Z');
const closedWith = (code, message) => ({
  'connection.update': {
    connection: 'close',
    lastDisconnect: {
      error: { message, output: { statusCode: code } },
      date: closedAt,
    },
  },
});
test('should back off while timeouts repeat and reset once the connection opens', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  jitter(t, 1);
  const probe = createProbe();
  const first = await probe.connect();
  await first.emit({ 'connection.update': { connection: 'open' } });
  await first.emit(closed(408));
  await probe.flush();
  t.mock.timers.tick(30000);
  await probe.flush();
  const second = probe.sockets.at(-1);
  await second.emit(closed(408));
  await probe.flush();
  t.mock.timers.tick(30000);
  await probe.flush();
  assert.equal(probe.sockets.length, 2);
  t.mock.timers.tick(30000);
  await probe.flush();
  assert.equal(probe.sockets.length, 3);
  const third = probe.sockets.at(-1);
  await third.emit({ 'connection.update': { connection: 'open' } });
  await third.emit(closed(408));
  await probe.flush();
  t.mock.timers.tick(30000);
  await probe.flush();
  assert.equal(probe.sockets.length, 4);
  assert.equal(probe.authDeleted, 0);
});

test('should wait a random 5 to 30 seconds before the first reconnect after a 428', async (t) => {
  for (const [random, wait] of [
    [0, 5000],
    [0.5, 17500],
    [1, 30000],
  ]) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.mock.method(Math, 'random', () => random);
    const probe = createProbe();
    const first = await probe.connect();
    await first.emit({ 'connection.update': { connection: 'open' } });
    await first.emit(closedWith(428, 'Connection Terminated'));
    await probe.flush();
    t.mock.timers.tick(wait - 1);
    await probe.flush();
    assert.equal(probe.sockets.length, 1, `not before ${wait} ms`);
    t.mock.timers.tick(1);
    await probe.flush();
    assert.equal(probe.sockets.length, 2, `at ${wait} ms`);
    t.mock.restoreAll();
    t.mock.timers.reset();
  }
});

const refused = 'WebSocket Error (Socks5 proxy rejected connection - Failure)';
async function failProxy(probe, t, count, message = refused) {
  for (let failure = 0; failure < count; failure++) {
    await probe.sockets.at(-1).emit(closedWith(500, message));
    await probe.flush();
    t.mock.timers.tick(15 * 60000);
    await probe.flush();
  }
}

test('should open a parked session again on its slow retry once the provider recovers', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  jitter(t, 1);
  const probe = createProbe();
  probe.persistedCreds = pairedCreds();
  await probe.connect();
  await failProxy(probe, t, PARK_AFTER_FAILURES);
  t.mock.timers.tick(60 * 60000);
  await probe.flush();
  const retry = probe.sockets.at(-1);
  await retry.emit({ 'connection.update': { connection: 'open' } });
  await probe.flush();
  assert.equal(probe.service.stateConnection.state, 'open');
  await retry.emit(closedWith(500, refused));
  await probe.flush();
  t.mock.timers.tick(60000);
  await probe.flush();
  assert.equal(
    probe.sockets.at(-1) !== retry,
    true,
    'an open session backs off from the start again',
  );
});

test('pause cancels a retry, survives registration, and resumes with the same auth', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const probe = createProbe();
  probe.persistedCreds = pairedCreds();
  const old = await probe.connect();
  await old.emit(closed(428));
  await probe.flush();
  const reason = 'proxy_outage_paused';
  const paused = await probe.service.controlSession('pause', reason);
  assert.deepEqual(await probe.service.controlSession('pause', reason), paused);
  await old.emit(closed(401));
  t.mock.timers.tick(3600000);
  await probe.flush();
  assert.equal(old.closes, 1);
  assert.equal(old.logouts, 0);
  assert.equal(probe.authDeleted, 0);
  assert.equal(probe.sockets.length, 1);
  await assert.rejects(probe.connect(), /held/);
  const persisted = probe.db.at(-1);
  assert.deepEqual(persisted, {
    pausedAt: paused.pausedAt,
    pauseReason: reason,
    connectionStatus: 'close',
  });
  const next = createProbe();
  next.persistedCreds = probe.persistedCreds;
  await bootRegistration(
    {
      restorePause: next.service.restorePause.bind(next.service),
      connectOnBoot: () => assert.fail('paused instance booted'),
    },
    { ...persisted, connectionStatus: 'open' },
  );
  await assert.rejects(next.connect(), /held/);
  assert.deepEqual(
    await next.service.controlSession('resume', 'route_parked'),
    paused,
  );
  assert.equal(next.sockets.length, 0);
  await next.service.controlSession('resume', reason);
  await next.flush();
  assert.deepEqual(next.db.at(-1), {
    pausedAt: null,
    pauseReason: null,
    connectionStatus: 'connecting',
  });
  assert.deepEqual(next.sockets[0].auth.creds, pairedCreds());
  assert.equal(next.authDeleted, 0);
});
