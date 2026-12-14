import { createHmac, timingSafeEqual } from 'node:crypto';
import { type Activity, type PortfolioRepository, sessionEmail } from '@bg/core';
import { createRateLimiter } from '../http/rate-limit';
import { readJsonWithin, refuseCrossSite, refuseNonJson } from '../http/requests';
import { BOT } from '../visits/anonymous-traffic';
import type { createGeoIpLookup } from '../visits/geo-ip';
import { snapshotVisit } from '../visits/visit-recorder';

export function collectionMode(env: Record<string, string | undefined>) {
  const enabled = env.VISITS_ENABLED === '1' && env.VISITS_PROFILES_ENABLED === '1' && (env.VISITS_PROFILE_SECRET?.length ?? 0) >= 32;
  return { enabled, geo: enabled && env.VISITS_GEOIP_ENABLED === '1' };
}
export const { enabled: profilesEnabled, geo: geoEnabled } = collectionMode(process.env);
const name = 'bg_profile';
const validPath = /^\/(?:resume|projects(?:\/[1-9]\d{0,9})?)?$/;
const safeId = /^[\w-]{1,80}$/;
const action = /^(?:navigation|card|github|live|contact|pdf|terminal|language|link|command)$/;
const cookie = (req: Request, key: string) => new Bun.CookieMap(req.headers.get('cookie') ?? '').get(key);
function setCookie(res: Response, key: string, value: string, age: number) {
  res.headers.append(
    'Set-Cookie',
    `${key}=${value}; Max-Age=${age}; Path=/; HttpOnly; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`,
  );
  res.headers.set('Cache-Control', 'private, no-cache');
}
export function clearProfile(req: Request, res: Response) {
  for (const key of [name, 'bg_landing']) if (cookie(req, key)) setCookie(res, key, '', 0);
}
export function sameOrigin(req: Request, trust = false) {
  const u = new URL(req.url);
  if (trust && req.headers.get('x-forwarded-proto') === 'https') u.protocol = 'https:';
  return !refuseCrossSite(req) && req.headers.get('origin') === u.origin;
}
function destination(raw: unknown, base: string) {
  if (typeof raw !== 'string' || raw.length > 2048) return '';
  if (/^(?:en|ru|email|help|ls|cat|clear|projects|open|uptime|whoami|github|linkedin|resume|cv)$/.test(raw)) return raw;
  if (!raw.startsWith('/') && !/^(?:https?:\/\/|mailto:)/i.test(raw)) return '';
  const u = URL.parse(raw, base);
  if (!u || !raw) return '';
  if (u.protocol === 'mailto:') return 'email';
  if (!['http:', 'https:'].includes(u.protocol)) return '';
  if (u.host === new URL(base).host) return validPath.test(u.pathname) ? u.pathname : u.pathname.endsWith('.pdf') ? '/resume.pdf' : '';
  if (!/^https?:\/\//i.test(raw)) return '';
  return (u.hostname + u.pathname).slice(0, 200);
}
type Store = Pick<PortfolioRepository, 'append' | 'enrich' | 'gap'>;
type Landing = { profile: string; at: number; path: string; referrer: string; source: string };
export class Capture {
  private pending = new Map<string, Landing>();
  private limiter = createRateLimiter({ limit: 180, windowMs: 60000 });
  private writing = 0;
  constructor(
    private store: Store,
    private secret: string,
    private lookup?: ReturnType<typeof createGeoIpLookup>,
    private trust = false,
  ) {}
  private sign(text: string) {
    return createHmac('sha256', this.secret).update(text).digest('hex');
  }
  private profile(req: Request) {
    if (BOT.test(req.headers.get('user-agent') ?? '') || sessionEmail(req)) return null;
    const token = cookie(req, name);
    if (!token || !/^[a-f0-9-]{36}\.\d{13}\.[0-9a-f]{64}$/.test(token)) return null;
    const [id, expiry, signature] = token.split('.');
    if (Number(expiry) <= Date.now() || !timingSafeEqual(Buffer.from(signature), Buffer.from(this.sign(`${id}.${expiry}`)))) return null;
    return this.sign(`profile:${id}`).slice(0, 32);
  }
  private save(event: Activity) {
    if (this.writing >= 32) {
      this.drop();
      return;
    }
    this.writing++;
    void this.store
      .append(event)
      .then(async (created) => {
        if (!created || !event.ip || !this.lookup) return;
        const geo = await this.lookup(event.ip);
        if (geo) await this.store.enrich(event.profile, event.id, geo);
      })
      .catch(() => this.drop())
      .finally(() => this.writing--);
  }
  private lastGap = 0;
  private drop() {
    if (Date.now() - this.lastGap < 60000) return;
    this.lastGap = Date.now();
    void this.store.gap(this.lastGap).catch(() => console.warn('Activity unavailable'));
  }
  private record(req: Request, ip: string | null, landing: Landing, id: string) {
    const { profile, at, path, source, referrer } = landing;
    const info = snapshotVisit(req, { path, userAgent: (req.headers.get('user-agent') ?? '').slice(0, 1024) }, ip);
    this.save({ ...info, referrer: referrer || null, profile, id, at, source, kind: 'view' });
  }
  page(req: Request, res: Response, path: string, ip: string | null) {
    if (!validPath.test(path) || BOT.test(req.headers.get('user-agent') ?? '') || sessionEmail(req)) return;
    const at = Date.now();
    const existing = this.profile(req);
    const profile = existing ?? this.issue(res, at);
    const url = new URL(req.url);
    const label = url.searchParams.get('utm_source')?.trim();
    const ref = URL.parse(req.headers.get('referer') ?? '');
    const referrer = ref && /^https?:$/.test(ref.protocol) && ref.host !== url.host && ref.origin.length <= 256 ? ref.origin : '';
    const source = label && /^[a-z0-9_-]{1,48}$/i.test(label) ? label.toLowerCase() : referrer || 'unknown';
    const landing = { profile, at, path, source, referrer };
    const id = crypto.randomUUID();
    if (existing) {
      this.confirm(req, existing, ip);
      this.record(req, ip, landing, id);
      return;
    }
    for (const [key, item] of this.pending) {
      if (item.at > at - 60000 && this.pending.size < 2048) break;
      this.pending.delete(key);
    }
    this.pending.set(id, landing);
    setCookie(res, 'bg_landing', id, 60);
    setTimeout(() => this.pending.delete(id), 60000).unref();
  }
  private issue(res: Response, at: number) {
    const id = crypto.randomUUID();
    const unsigned = `${id}.${at + 2592000000}`;
    setCookie(res, name, `${unsigned}.${this.sign(unsigned)}`, 2592000);
    return this.sign(`profile:${id}`).slice(0, 32);
  }
  private confirm(req: Request, profile: string, ip: string | null) {
    const id = cookie(req, 'bg_landing');
    if (!id) return;
    const landing = this.pending.get(id);
    if (!landing || landing.profile !== profile || landing.at <= Date.now() - 60000) return;
    this.pending.delete(id);
    this.record(req, ip, landing, id);
  }
  pdf(req: Request) {
    const profile = this.profile(req);
    if (profile) this.save({ profile, at: Date.now(), id: crypto.randomUUID(), path: '/resume.pdf', kind: 'pdf' });
  }
  turn(req: Request, turn: { conversation: string; id: string; question: string; answer: string; outcome: string; at: number }) {
    const profile = this.profile(req);
    if (!profile || !sameOrigin(req, this.trust)) return;
    const page = URL.parse(req.headers.get('referer') ?? '')?.pathname ?? '/';
    const conversation = safeId.test(turn.conversation) ? turn.conversation : crypto.randomUUID();
    const id = this.sign(JSON.stringify([profile, conversation, turn.id])).slice(0, 40);
    this.save({ ...turn, conversation, id, profile, path: validPath.test(page) ? page : '/', kind: 'turn' });
  }
  async ingest(req: Request, ip: string | null) {
    const empty = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    if (!sameOrigin(req, this.trust) || refuseNonJson(req)) return new Response(null, { status: 403 });
    const profile = this.profile(req);
    if (!profile) return empty();
    if (!this.limiter.take(profile).ok) return new Response(null, { status: 429 });
    const body = await readJsonWithin(req, 4096);
    if (!body.ok) return body.response;
    this.confirm(req, profile, ip);
    const v = body.value as Record<string, unknown>;
    if (v?.kind === 'confirm') return empty();
    const bad = () => new Response(null, { status: 400 });
    if (
      !v ||
      typeof v.id !== 'string' ||
      !safeId.test(v.id) ||
      typeof v.path !== 'string' ||
      !validPath.test(v.path) ||
      typeof v.page !== 'string' ||
      !safeId.test(v.page)
    )
      return bad();
    const base = { profile, id: `event:${v.id}`, path: v.path, page: v.page, at: Date.now() };
    if (v.kind === 'time' && typeof v.ms === 'number' && Number.isInteger(v.ms) && v.ms > 0 && v.ms <= 60000)
      this.save({ ...base, kind: 'time', ms: v.ms });
    else if (v.kind === 'action' && typeof v.control === 'string' && action.test(v.control))
      this.save({ ...base, kind: 'action', control: v.control, destination: destination(v.destination, req.url) });
    else return bad();
    return empty();
  }
}
