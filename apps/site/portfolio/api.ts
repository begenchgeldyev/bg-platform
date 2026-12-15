import { timingSafeEqual } from 'node:crypto';
import { midnight, type PortfolioQuery, tomskDay } from '@bg/core';
import type { LanguageModel } from 'ai';
import { createRateLimiter } from '../http/rate-limit';
import { readJsonWithin, refuseNonJson } from '../http/requests';
import { normalizeIp } from '../visits/routable-ip';
import { checkModel, type Operations } from './operations';
export function filters(body: unknown, now = Date.now()): PortfolioQuery | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const v = body as PortfolioQuery;
  const { report, from, to, profile, path, ip, page } = v;
  if (!['summary', 'daily', 'profiles', 'timeline', 'turns'].includes(report)) return null;
  if (Object.keys(v).some((k) => !['report', 'from', 'to', 'profile', 'path', 'ip', 'page'].includes(k))) return null;
  if (
    ![from, to].every(
      (d) => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(midnight(d)) && tomskDay(midnight(d)) === d,
    )
  )
    return null;
  if (from > to || to > tomskDay(now) || midnight(from) < now - 367 * 86400000) return null;
  if (page !== undefined && (!Number.isSafeInteger(page) || page > 10000 || page < 1)) return null;
  if (report !== 'turns' && (profile !== undefined) !== (report === 'timeline')) return null;
  if (profile !== undefined && (typeof profile !== 'string' || !/^[a-f0-9]{32}$/.test(profile))) return null;
  if ((ip !== undefined || path !== undefined) && report !== 'profiles') return null;
  if (path !== undefined && (typeof path !== 'string' || !/^\/(?:resume|projects(?:\/\d{1,10})?)?$/.test(path))) return null;
  if (ip !== undefined && (typeof ip !== 'string' || !normalizeIp(ip))) return null;
  return { ...v, ip: ip ? (normalizeIp(ip) ?? undefined) : undefined };
}
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
export function reply(body: unknown, status = 200) {
  const raw = JSON.stringify(body);
  if (Buffer.byteLength(raw) > 1024 * 1024) return Response.json({ error: 'narrow range' }, { headers, status: 413 });
  return new Response(raw, { headers: { ...headers, 'Content-Type': 'application/json' }, status });
}
export type ReportStore = { read: (query: PortfolioQuery) => Promise<object> };
export async function report(req: Request, store: ReportStore, internal = false) {
  if (refuseNonJson(req)) return reply(null, 415);
  const body = await readJsonWithin(req, 4096);
  const query = body.ok ? filters(body.value) : null;
  if (!query) return reply(null, 400);
  try {
    const result = await store.read(query);
    if (!internal && 'counters' in result) {
      const { counters: _, ...compact } = result;
      return reply(compact);
    }
    return reply(result);
  } catch {
    return reply({ error: 'unavailable' }, 503);
  }
}

type Scope = 'analytics' | 'terminal-events' | 'model-check';
type Tokens = Record<Scope, string | undefined>;
export class PantheonApi {
  private limiter = createRateLimiter({ limit: 120, windowMs: 60000 });
  constructor(
    private store: ReportStore,
    private operations: Operations | undefined,
    private model: LanguageModel | null,
    private tokens: Tokens,
  ) {}
  async handle(scope: Scope, req: Request) {
    const key = this.tokens[scope];
    if (!key || key.length < 32 || Object.values(this.tokens).filter((v) => v === key).length !== 1) return reply(null, 404);
    const expected = Buffer.from(`Bearer ${key}`);
    const actual = Buffer.from(req.headers.get('authorization') ?? '');
    if (req.headers.has('origin') || actual.length !== expected.length || !timingSafeEqual(expected, actual)) return reply(null, 403);
    if (!this.limiter.take(scope).ok) return reply(null, 429);
    if (scope === 'analytics') return report(req, this.store);
    if (!this.operations) return reply(null, 503);
    try {
      if (scope === 'terminal-events') {
        const params = new URL(req.url).searchParams;
        const generation = params.get('generation') ?? '';
        const cursor = params.get('after') ?? '0';
        if (!/^\d{1,15}$/.test(cursor) || generation.length > 64) return reply(null, 400);
        return reply(await this.operations.poll(Number(cursor), generation, req.signal));
      }
      if (req.body || new URL(req.url).search) return reply(null, 400);
      const started = Date.now();
      const slot = Math.floor(started / 10800000);
      if (!this.operations.reserve(slot)) return reply({ version: 1, slot }, 409);
      const outcome = await checkModel(this.model);
      this.operations.record('probe', outcome, started);
      return reply({ version: 1, slot, outcome });
    } catch {
      return reply({ error: 'unavailable' }, 503);
    }
  }
}
