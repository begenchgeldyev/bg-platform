import type { VisitGeography } from '@bg/core';
import { normalizeRoutableIp } from './routable-ip';

const PROVIDER_URL = 'https://free.freeipapi.com/api/v1/json/';
const TIMEOUT_MS = 1_000;
const POSITIVE_TTL_MS = 3_600_000;
const NEGATIVE_TTL_MS = 30_000;
const DEFAULT_COOLDOWN_MS = 30_000;
const CACHE_LIMIT = 256;
const IN_FLIGHT_LIMIT = 4;
const RESPONSE_LIMIT_BYTES = 16_384;
const NAME_LIMIT = 128;
const PROVIDER_BURST_WINDOW_MS = 10_000;
const PROVIDER_MINUTE_WINDOW_MS = 60_000;
const BURST_BUDGET = 9;
const MINUTE_BUDGET = 50;

type LookupResult = VisitGeography | null;
type CacheEntry = { result: LookupResult; expiresAt: number };
type GeoIpDependencies = { fetch?: (url: string, init: RequestInit) => Promise<Response>; now?: () => number };

function geographyName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name.length > 0 && name.length <= NAME_LIMIT && !name.includes('\0') ? name : null;
}

async function readGeography(response: Response, signal: AbortSignal): Promise<LookupResult> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';

  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > RESPONSE_LIMIT_BYTES) return null;
      text += decoder.decode(value, { stream: true });
    }
    if (signal.aborted) return null;
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }

  const payload: unknown = JSON.parse(text + decoder.decode());
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const { countryName, cityName } = payload as Record<string, unknown>;
  const country = geographyName(countryName);
  const city = geographyName(cityName);
  return country || city ? { country, city } : null;
}

function retryAt(value: string | null, now: number): number {
  if (value && /^\d+$/.test(value)) {
    const time = now + Number(value) * 1_000;
    if (Number.isFinite(time)) return time;
  } else if (value) {
    const date = new Date(value);
    if (date.getTime() >= now && date.toUTCString() === value) return date.getTime();
  }
  return now + DEFAULT_COOLDOWN_MS;
}

async function withTimeout(request: (signal: AbortSignal) => Promise<LookupResult>): Promise<LookupResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, TIMEOUT_MS);
  });
  try {
    return await Promise.race([request(controller.signal), timeout]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function createGeoIpLookup({ fetch: fetchIp = fetch, now = Date.now }: GeoIpDependencies = {}) {
  const cache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<LookupResult>>();
  let requestStarts: number[] = [];
  let cooldownUntil = -Infinity;
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;

  function expireCache() {
    clearTimeout(expiryTimer);
    const time = now();
    let next = Infinity;
    for (const [address, entry] of cache) {
      if (entry.expiresAt <= time) cache.delete(address);
      else next = Math.min(next, entry.expiresAt);
    }
    if (next !== Infinity) {
      expiryTimer = setTimeout(expireCache, next - time);
      expiryTimer.unref();
    }
  }

  async function fetchGeography(ip: string, signal: AbortSignal): Promise<LookupResult> {
    const response = await fetchIp(`${PROVIDER_URL}${ip}`, { method: 'GET', redirect: 'error', referrerPolicy: 'no-referrer', signal });
    if (signal.aborted || !response.ok) {
      if (!signal.aborted && response.status === 429) {
        cooldownUntil = Math.max(cooldownUntil, retryAt(response.headers.get('Retry-After'), now()));
      }
      void response.body?.cancel().catch(() => {});
      return null;
    }
    return readGeography(response, signal);
  }

  function reserveRequest(time: number): boolean {
    if (time < cooldownUntil || inFlight.size >= IN_FLIGHT_LIMIT) return false;
    requestStarts = requestStarts.filter((start) => start > time - PROVIDER_MINUTE_WINDOW_MS);
    if (requestStarts.length >= MINUTE_BUDGET) return false;
    if (requestStarts.filter((start) => start > time - PROVIDER_BURST_WINDOW_MS).length >= BURST_BUDGET) return false;
    requestStarts.push(time);
    return true;
  }

  return async (ip: string): Promise<LookupResult> => {
    const address = normalizeRoutableIp(ip);
    if (address === null) return null;

    const time = now();
    const cached = cache.get(address);
    if (cached) {
      cache.delete(address);
      if (cached.expiresAt > time) {
        cache.set(address, cached);
        return cached.result;
      }
    }

    const pending = inFlight.get(address);
    if (pending) return pending;
    if (!reserveRequest(time)) return null;

    const lookup = Promise.resolve().then(async () => {
      try {
        const result = await withTimeout((signal) => fetchGeography(address, signal));
        if (cache.size >= CACHE_LIMIT) {
          const oldest = cache.keys().next();
          if (!oldest.done) cache.delete(oldest.value);
        }
        cache.set(address, { result, expiresAt: now() + (result ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS) });
        expireCache();
        return result;
      } finally {
        inFlight.delete(address);
      }
    });
    inFlight.set(address, lookup);
    return lookup;
  };
}
