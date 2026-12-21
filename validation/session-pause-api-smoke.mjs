import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { PrismaClient } = createRequire('/evolution/package.json')(
  '@prisma/client',
);
const db = new PrismaClient();
const instanceName = 'synthetic-pause';
const reason = 'proxy_outage_paused';
const creds = JSON.stringify({ synthetic: 'retained' });
const stored = () =>
  db.instance.findUniqueOrThrow({ where: { name: instanceName } });
async function request(path, body, apikey = 'synthetic-validation-only') {
  return fetch(`http://127.0.0.1:8080/instance/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { apikey, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
}

try {
  if (process.argv[2] === 'pause') {
    const created = await request('create', {
      instanceName,
      integration: 'WHATSAPP-BAILEYS',
      qrcode: false,
    });
    assert.equal(created.status, 201);
    const instance = await stored();
    await db.session.create({ data: { sessionId: instance.id, creds } });
    const body = { reason, instances: [instanceName, 'absent'] };
    assert.equal((await request('pause', body, instance.token)).status, 401);
    const response = await request('pause', body);
    assert.equal(response.status, 200);
    const [paused, missing] = await response.json();
    assert.deepEqual(missing, { instanceName: 'absent', status: 'missing' });
    assert.deepEqual(paused, {
      instanceName,
      status: 'paused',
      reason,
      pausedAt: (await stored()).pausedAt.toISOString(),
    });
  } else {
    const instance = await stored();
    assert.equal(instance.pauseReason, reason);
    const connect = await request(`connect/${instanceName}`);
    assert.equal((await connect.json()).error, true);
    const state = await request(`connectionState/${instanceName}`);
    assert.equal((await state.json()).instance.state, 'close');
    const session = await db.session.findUniqueOrThrow({
      where: { sessionId: instance.id },
    });
    assert.equal(session.creds, creds);
    const response = await request(`resume/${instanceName}`, { reason });
    assert.deepEqual(await response.json(), [
      { instanceName, status: 'resumed' },
    ]);
    const resumed = await stored();
    assert.equal(resumed.pausedAt, null);
    assert.equal(resumed.pauseReason, null);
    process.stdout.write(
      'PASS session pause, authentication, retained Prisma credentials, container replacement and resume\n',
    );
  }
} finally {
  await db.$disconnect();
}
