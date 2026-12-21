import { readFile, writeFile } from 'node:fs/promises';
import { transform } from 'esbuild';

const source = await readFile(
  '/src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts',
  'utf8',
);
const names = [
  'enqueueLifecycle',
  'reconnectDelay',
  'resetReconnect',
  'requestTunnel',
  'publishReconnecting',
  'park',
  'scheduleReconnect',
  'admitReconnect',
  'setProxy',
  'closeReport',
  'isCurrent',
  'retireSession',
  'restorePause',
  'controlSession',
  'scopeAuthState',
  'logoutInstance',
  'logoutSession',
  'connectionUpdate',
  'publishConnectionEvent',
  'createClient',
  'connectToWhatsapp',
  'connectOnBoot',
  'openSession',
  'reloadConnection',
  'eventHandler',
];
const methods = names.map((name) => {
  const pattern = new RegExp(
    '  (?:private|public) (?:async )?' + name + '(?:<[^\\n]+>)?\\(',
  );
  const match = pattern.exec(source);
  if (!match) {
    throw new Error('Cannot locate ' + name);
  }
  const start = match.index;
  const next = /\n {2}(?:private|public|protected) /.exec(
    source.slice(start + match[0].length),
  );
  if (!next) throw new Error('Cannot locate end of ' + name);
  return source.slice(start, start + match[0].length + next.index);
});
const helper = /\nfunction describeError[\s\S]+?\n}\n/.exec(source);
if (!helper) throw new Error('Cannot locate describeError');
const describeError = helper[0];
// Keep each session independent of the process-wide connection limit.
const policySource = await readFile(
  '/src/utils/reconnectPolicy.ts',
  'utf8',
);
const gateDeclaration = 'export const tunnelGate = new TunnelGate();';
if (!policySource.includes(gateDeclaration))
  throw new Error('Cannot locate the tunnel gate');
const policy = policySource
  .replace(gateDeclaration, '')
  .replace(/^export /gm, '');
const monitorSource = await readFile(
  '/src/api/services/monitor.service.ts',
  'utf8',
);
const timerStart = monitorSource.indexOf('  public delInstanceTime(');
const timerEnd = monitorSource.indexOf(
  '  public async instanceInfo(',
  timerStart,
);
if (timerStart < 0 || timerEnd < timerStart)
  throw new Error('Cannot locate actual monitor expiry methods');
const monitorMethods = monitorSource.slice(timerStart, timerEnd);
// The boot registration of an instance (setInstance), as written.
const bootStart = monitorSource.indexOf('  private async setInstance(');
const bootEnd = monitorSource.indexOf('\n  }\n', bootStart);
if (bootStart < 0 || bootEnd < bootStart)
  throw new Error('Cannot locate the monitor boot registration');
const bootMethod = monitorSource.slice(bootStart, bootEnd + '\n  }\n'.length);
const { code } = await transform(
  `
${describeError}
${policy}
const tunnelGate = new TunnelGate({
  ratePerSecond: 1e9, burst: 1e9, perInstancePerHour: 1e9,
  refusingInstances: 1e9, refusalWindowMs: 1, breakerOpenMs: 1,
});
export { PARK_AFTER_FAILURES };
const Events = new Proxy({}, {get: (_, name) => name});
const DisconnectReason = {loggedOut: 401, forbidden: 403, badSession: 500, connectionClosed: 428, restartRequired: 515};
class InternalServerErrorException extends Error {}
const delay = async () => {};
const P = () => ({});
const fetchLatestWaWebVersion = async () => ({ version: [2, 0, 0] });
const makeCacheableSignalKeyStore = keys => keys;
const useVoiceCallsBaileys = () => {};
import { createRequire } from 'node:module';
const { makeProxyAgent } = createRequire(import.meta.url)('/evolution/dist/utils/makeProxyAgent.js');
const axios = {get: async () => ({data: activeProbe.proxyList})};
export async function mediaSocketConfig(proxy, proxyList = '') {
  const probe = createProbe();
  probe.service.localProxy = proxy;
  probe.proxyList = proxyList;
  return (await probe.connect()).config;
}
let activeProbe;
let sequence = 0;
const probes = new Map();
const Integration = {WHATSAPP_BAILEYS: 'WHATSAPP-BAILEYS'};
class ActualMonitor {${monitorMethods}}
const waMonitor = {clearDelInstanceTime: id => {
  probes.get(id).timerCleared++;
  probes.get(id).monitor.clearDelInstanceTime(id);
}};
const qrcode = {toDataURL: (qr, opts, callback) => {
  const result = activeProbe.renderQr(qr);
  if (callback) { result.then(value => callback(null, value)); return; }
  return result;
}};
const qrcodeTerminal = {generate() {}};
const useMultiFileAuthStatePrisma = async id => ({ removeCreds: async () => { probes.get(id).authDeleted++; } });
// The probe whose service asked for the socket: its retry counter cache carries it.
const PROBE = Symbol('probe');
const makeWASocket = config => {
  const probe = config.msgRetryCounterCache?.[PROBE] ?? activeProbe;
  if (probe.failSocket) throw new Error('Synthetic socket creation failure');
  const socket = {
    config, auth: config.auth, callbacks: [], closes: 0, logouts: 0,
    user: {id: '15550001111@s.whatsapp.net'},
    ws: {on() {}, close() {}},
    end() { socket.closes++; },
    async logout() { socket.logouts++; },
    async requestPairingCode() { return 'synthetic-code'; },
    ev: {process(callback) {socket.callbacks.push(callback);}, emit() {}},
    async emit(events) {for (const callback of socket.callbacks) await callback(events);},
  };
  probe.sockets.push(socket);
  return socket;
};
// The channel's own setProxy stores the proxy and takes it as the session's; the probe keeps it.
class Channel {
  async setProxy(data) {
    probes.get(this.instance.id).proxies.push(data);
    Object.assign(this.localProxy, data);
  }
}
let bootChannel;
const channelController = {init: () => bootChannel};
class BootMonitor {
${bootMethod}
}
/** Registers \`instance\` as the boot does; answers whether it was registered before it connected. */
export async function bootRegistration(instance, persisted = {}) {
  const monitor = new BootMonitor();
  Object.assign(monitor, {waInstances: {}, logger: {info() {}}});
  let registeredFirst;
  bootChannel = {
    setInstance() {},
    connectOnBoot: async () => {registeredFirst = monitor.waInstances.booting === bootChannel;},
    ...instance,
  };
  await monitor.setInstance({instanceName: 'booting', connectionStatus: 'open', integration: Integration.WHATSAPP_BAILEYS, ...persisted});
  return {registeredFirst, registered: monitor.waInstances.booting === bootChannel};
}
class ActualService extends Channel {
${methods.join('\n')}
}
export function createProbe() {
  const probe = {sockets: [], authWrites: [], authDeleted: 0, timerCleared: 0, db: [], webhooks: [], timers: [], errors: [], warnings: [], proxies: [],
    deliverWebhook: async () => {}, syncChats: async () => {}, persistedCreds: {}, settings: async () => ({}), renderQr: async qr => 'data:' + qr, persist: async () => {},
  };
  const id = String(++sequence);
  probes.set(id, probe);
  const service = new ActualService();
  Object.assign(service, {
    instance: {id, name: id, qrcode: {count: 0}}, instanceId: id, instanceName: id,
    stateConnection: {state: 'close'}, endSession: false, isDeleting: false, proxyFailures: 0, parked: false,
    localProxy: {},
    msgRetryCounterCache: {[PROBE]: probe},
    eventProcessingQueue: Promise.resolve(),
    logger: {info() {}, error(entry) {probe.errors.push(entry);}, warn(entry) {probe.warnings.push(entry);}, verbose() {}, log() {}},
    localSettings: {}, localWebhook: {}, configService: {get(name) {return {
      DATABASE: {SAVE_DATA: {INSTANCE: true}}, CACHE: {REDIS: {ENABLED: false}}, PROVIDER: {ENABLED: false},
      CHATWOOT: {ENABLED: false}, QRCODE: {LIMIT: 30, COLOR: '#000000'}
    }[name] ?? {}; }},
    prismaRepository: {instance: {update: async data => {probe.db.push(data.data);}}, session: {findFirst: async () => null}},
    messageProcessor: {mount() {}, onDestroy() {}}, messageHandle: {'messages.upsert': async () => {}},
    chatHandle: {'chats.upsert': chats => probe.syncChats(chats)},
    loadChatwoot() {}, loadSettings() {}, loadWebhook() {}, loadProxy() {},
    findSettings: () => probe.settings(),
    sendDataWebhook: (type, data) => {probe.webhooks.push({type, data}); return probe.deliverWebhook();},
    eventEmitter: {emit() {}},
    getProfileName: async () => 'Synthetic', profilePicture: async () => ({profilePictureUrl: null}),
    defineAuthState: async () => {
      const id = probe.sockets.length;
      const creds = structuredClone(probe.persistedCreds);
      return {state: {creds, keys: {get: async () => ({}), set: async data => {await probe.persist(); probe.authWrites.push({id, kind: 'keys', data});}}},
        saveCreds: async () => {await probe.persist(); probe.persistedCreds = structuredClone(creds); probe.authWrites.push({id, kind: 'creds'});}};
    },
  });
  probe.monitor = new ActualMonitor();
  Object.assign(probe.monitor, {
    configService: {get: () => 1}, delInstanceTimeouts: {}, waInstances: {[id]: service},
    eventEmitter: {emit: (...args) => {probe.removals.push(args);}},
  });
  probe.removals = [];
  service.integration = 'WHATSAPP-BAILEYS';
  probe.armExpiry = () => probe.monitor.delInstanceTime(id);
  probe.service = service;
  probe.activate = () => {activeProbe = probe;};
  probe.connect = async number => {probe.activate(); return service.connectToWhatsapp(number);};
  probe.flush = async () => {await service.eventProcessingQueue; await Promise.resolve();};
  probe.activate();
  return probe;
}
`,
  { loader: 'ts', format: 'esm', target: 'node24' },
);
await writeFile('session-lifecycle.mjs', code);
