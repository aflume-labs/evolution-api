import type { BinaryNode } from 'baileys';

type ReachoutClient = {
  query: (node: BinaryNode, timeoutMs?: number) => Promise<BinaryNode>;
  generateMessageTag: () => string;
};

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function expiry(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{1,12}$/.test(value) || Number(value) === 0) return null;
  const date = new Date(Number(value) * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Passive query from pinned Baileys rc14 socket.ts/mex.ts; never sends or retries a user message. */
export async function readReachoutStatus(client: ReachoutClient | undefined, connected: boolean) {
  const unknown = (reason: string) => ({
    observedAt: new Date().toISOString(),
    source: 'whatsapp_reachout_timelock',
    status: 'unknown',
    reason,
  });
  if (!connected) return unknown('session_unavailable');
  if (typeof client?.query !== 'function' || typeof client?.generateMessageTag !== 'function')
    return unknown('unsupported');
  try {
    const response = await client.query(
      {
        tag: 'iq',
        attrs: { id: client.generateMessageTag(), type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
        content: [{ tag: 'query', attrs: { query_id: '23983697327930364' }, content: Buffer.from('{"variables":{}}') }],
      },
      10000,
    );
    const result = Array.isArray(response?.content) ? response.content.find((node) => node.tag === 'result') : null;
    if (!(result?.content instanceof Uint8Array)) return unknown('malformed_response');
    const envelope = record(JSON.parse(Buffer.from(result.content).toString('utf8')));
    if (Array.isArray(envelope?.errors) && envelope.errors.length) return unknown('provider_error');
    const state = record(record(envelope?.data)?.xwa2_fetch_account_reachout_timelock);
    if (typeof state?.is_active !== 'boolean') return unknown('malformed_response');
    return {
      observedAt: new Date().toISOString(),
      source: 'whatsapp_reachout_timelock',
      status: state.is_active ? 'restricted' : 'not_restricted',
      isActive: state.is_active,
      timeEnforcementEnds: expiry(state.time_enforcement_ends),
      enforcementType:
        typeof state.enforcement_type === 'string' && /^[A-Z_]{1,64}$/.test(state.enforcement_type)
          ? state.enforcement_type
          : null,
    };
  } catch {
    return unknown('query_failed');
  }
}
