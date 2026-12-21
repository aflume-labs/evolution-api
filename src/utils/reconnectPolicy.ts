/** Why a socket closed, as far as the next reconnect cares. */
export type CloseKind = 'restart' | 'throttled' | 'proxy_broken' | 'ordinary';

/**
 * Who opens a tunnel: a 515 restart, an API request (connect, restart), the boot of the
 * process or a reconnect of the session on its own.
 */
export type TunnelOrigin = 'restart' | 'request' | 'boot' | 'reconnect';

const RESTART_REQUIRED = 515;

/**
 * - `restart`: WhatsApp asked for a restart (515) right after a pairing; it waits for nothing.
 * - `throttled`: the proxy refused the tunnel (`Socks5 proxy rejected connection`, a 469):
 *   the account is saturated, and an early retry only adds to it.
 * - `proxy_broken`: the proxy's exit re-signed TLS (`self-signed certificate in certificate
 *   chain`); the route fails the same way until its session changes.
 * - `ordinary`: anything else (428, 408, a lost connection).
 */
export function closeKind(statusCode: number | undefined, message: string | undefined): CloseKind {
  if (statusCode === RESTART_REQUIRED) return 'restart';
  const text = message ?? '';
  if (/socks5? proxy rejected|socks5? authentication failed|\b469\b/i.test(text)) return 'throttled';
  if (/certificate|CERT_/i.test(text)) return 'proxy_broken';
  return 'ordinary';
}

type Backoff = { floor: number; first: number; cap: number };

const ORDINARY: Backoff = { floor: 5_000, first: 30_000, cap: 5 * 60_000 };
const PROXY_FAILURE: Backoff = { floor: 30_000, first: 60_000, cap: 15 * 60_000 };

/**
 * The wait before reconnect `attempt` (0 for the first since the session last opened):
 * full jitter between a floor and a window that doubles up to a cap. An ordinary close
 * waits 5 to 30 seconds first, a refused or broken proxy 30 to 60 seconds, up to 15 minutes.
 */
export function reconnectDelay(kind: CloseKind, attempt: number, random: () => number = Math.random): number {
  if (kind === 'restart') return 0;
  const { floor, first, cap } = kind === 'ordinary' ? ORDINARY : PROXY_FAILURE;
  const window = Math.min(first * 2 ** Math.min(attempt, 16), cap);
  return Math.round(floor + random() * (window - floor));
}

export type SessionPause = { reason: 'route_parked' | 'proxy_outage_paused'; pausedAt: Date };

const PARKED_RETRY = { floor: 30 * 60_000, window: 60 * 60_000 };

/**
 * The wait of a parked session before its next try: a random 30 to 60 minutes, through the
 * gate as any reconnect. A provider that recovers lets it open again; one that does not
 * costs a tunnel or two an hour.
 */
export function parkedRetryDelay(random: () => number = Math.random): number {
  return Math.round(PARKED_RETRY.floor + random() * (PARKED_RETRY.window - PARKED_RETRY.floor));
}

/**
 * A request found no slot within `requestMaxWaitMs`: the caller asks again after
 * `retryAfterMs` (HTTP 429 with `Retry-After`) instead of holding its request and the
 * session's lifecycle while the fleet reconnects.
 */
export class TunnelBusyError extends Error {
  constructor(readonly retryAfterMs: number) {
    super('Tunnels busy: retry later');
    this.name = 'TunnelBusyError';
  }
}

export type TunnelsBusyAnswer = { error: true; busy: true; message: string; retryAfterSeconds: number };

/** The answer of a refused request; the router sends it as HTTP 429 with `Retry-After`. */
export function tunnelsBusy(error: TunnelBusyError): TunnelsBusyAnswer {
  return {
    error: true,
    busy: true,
    message: error.message,
    retryAfterSeconds: Math.max(1, Math.ceil(error.retryAfterMs / 1000)),
  };
}

/** Sends a refused request as HTTP 429 with `Retry-After`; false for any other answer. */
export function sentTunnelsBusy(
  response: unknown,
  res: { status: (code: number) => { set: (name: string, value: string) => { json: (body: unknown) => unknown } } },
): boolean {
  const answer = response as Partial<TunnelsBusyAnswer> | null;
  if (answer?.busy !== true || typeof answer.retryAfterSeconds !== 'number') return false;
  res.status(429).set('Retry-After', String(answer.retryAfterSeconds)).json(answer);
  return true;
}

export type TunnelGateOptions = {
  /** New tunnels per second across the fleet. */
  ratePerSecond: number;
  /** Tunnels the fleet may open at once before the rate applies. */
  burst: number;
  /** Tunnels one session may open per hour by reconnecting on its own. */
  perInstancePerHour: number;
  /** Distinct sessions whose tunnel was refused within `refusalWindowMs` that open the fleet breaker. */
  refusingInstances: number;
  refusalWindowMs: number;
  /** How long an open fleet breaker holds reconnects back. */
  breakerOpenMs: number;
  /** The longest a request waits for its slot; past it the request is told to come back. */
  requestMaxWaitMs: number;
};

export const DEFAULT_TUNNEL_GATE: TunnelGateOptions = {
  ratePerSecond: 1.5,
  burst: 3,
  perInstancePerHour: 6,
  refusingInstances: 3,
  refusalWindowMs: 2 * 60_000,
  breakerOpenMs: 2 * 60_000,
  requestMaxWaitMs: 3_000,
};

// Leave room for the initial tunnel within the hourly budget, even with a custom threshold.
const threshold = Number(process.env.PARK_AFTER_FAILURES);
export const PARK_AFTER_FAILURES =
  Number.isInteger(threshold) && threshold > 0 && threshold < DEFAULT_TUNNEL_GATE.perInstancePerHour ? threshold : 4;

const HOUR_MS = 60 * 60_000;

/**
 * - admitted: the tunnel holds a slot; open it after `wait` milliseconds.
 * - not admitted: the session's hourly cap or the open fleet breaker holds a reconnect
 *   back, the fleet has no slot for a reconnect or a boot yet (`fleet_rate`), or a request
 *   would wait longer than `requestMaxWaitMs` (`busy`); ask again after `wait` milliseconds.
 */
export type TunnelAdmission = {
  admitted: boolean;
  wait: number;
  reason?: 'instance_cap' | 'fleet_breaker' | 'fleet_rate' | 'busy';
};

/**
 * Admits the new tunnels of the fleet through one token bucket (generic cell rate): every
 * tunnel, requested or not, takes a slot, so together they never open more than
 * `ratePerSecond` after a burst of `burst`. A reconnect or a boot takes a slot only when
 * one is free now, and otherwise asks again when the next one frees (`fleet_rate`): it
 * reserves nothing ahead, so a reconnect storm leaves no backlog for a request to wait
 * behind. A request (connect, restart) reserves the next slot and waits for it, unless
 * that is longer than `requestMaxWaitMs`: then it is `busy` and reserves nothing. A 515
 * restart takes a slot and waits for nothing.
 *
 * A reconnect also needs its session under `perInstancePerHour` failed tunnels (an open
 * session or a new route forgets them) and the fleet breaker closed: it opens for
 * `breakerOpenMs` when tunnels of `refusingInstances` sessions are refused within
 * `refusalWindowMs` (the account is throttling).
 */
export class TunnelGate {
  private readonly interval: number;
  private readonly tolerance: number;
  private arrival = 0;
  private breakerUntil = 0;
  private readonly refusals = new Map<string, number>();
  private readonly tunnels = new Map<string, number[]>();

  constructor(
    private readonly options: TunnelGateOptions = DEFAULT_TUNNEL_GATE,
    private readonly clock: () => number = Date.now,
  ) {
    this.interval = Math.ceil(1000 / options.ratePerSecond);
    this.tolerance = (options.burst - 1) * this.interval;
  }

  admit(instance: string, origin: TunnelOrigin): TunnelAdmission {
    const now = this.clock();
    const recent = this.recent(instance, now);
    if (origin === 'reconnect') {
      const cap = this.options.perInstancePerHour;
      if (recent.length >= cap)
        return { admitted: false, wait: recent[recent.length - cap] + HOUR_MS - now, reason: 'instance_cap' };
      if (this.breakerUntil > now) return { admitted: false, wait: this.breakerUntil - now, reason: 'fleet_breaker' };
    }
    const slot = Math.max(this.arrival, now);
    const wait = origin === 'restart' ? 0 : Math.max(0, slot - this.tolerance - now);
    if (wait > 0 && (origin === 'reconnect' || origin === 'boot'))
      return { admitted: false, wait, reason: 'fleet_rate' };
    if (wait > this.options.requestMaxWaitMs) return { admitted: false, wait, reason: 'busy' };
    this.arrival = slot + this.interval;
    this.tunnels.set(
      instance,
      [...recent, now + wait].sort((a, b) => a - b),
    );
    return { admitted: true, wait };
  }

  /** A tunnel of `instance` was refused by the proxy; true when this opened the fleet breaker. */
  refused(instance: string): boolean {
    const now = this.clock();
    this.refusals.set(instance, now);
    for (const [name, at] of this.refusals) if (at <= now - this.options.refusalWindowMs) this.refusals.delete(name);
    if (this.breakerUntil > now || this.refusals.size < this.options.refusingInstances) return false;
    this.breakerUntil = now + this.options.breakerOpenMs;
    this.refusals.clear();
    return true;
  }

  /**
   * A session opened: its own refusal no longer counts toward the breaker, and its
   * tunnels toward its hourly cap, so a session that drops and opens again is never held.
   */
  sessionOpened(instance: string): void {
    this.forgetTunnels(instance);
  }

  /** A session got a new route: the failed tunnels and the refusal of the old one count no more. */
  forgetTunnels(instance: string): void {
    this.refusals.delete(instance);
    this.tunnels.delete(instance);
  }

  private recent(instance: string, now: number): number[] {
    const kept = (this.tunnels.get(instance) ?? []).filter((at) => at > now - HOUR_MS);
    if (kept.length === 0) this.tunnels.delete(instance);
    return kept;
  }
}

/** The gate of this process: every session of the fleet runs in it. */
export const tunnelGate = new TunnelGate();
