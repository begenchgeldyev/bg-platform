import { sessionEmail, type VisitGeography, type VisitInput, type VisitsRepository } from '@bg/core';
import { resolveLang } from '../i18n';
import { normalizeIp, normalizeRoutableIp } from './routable-ip';

const MAX_PATH_LENGTH = 1024;
const MAX_REFERRER_LENGTH = 2048;
const MAX_USER_AGENT_LENGTH = 1024;
const MAX_CONCURRENT = 4;
const MAX_PENDING = 32;
const BOT = /\b(?:[\w-]*bot|crawler|spider|slurp|headlesschrome|curl|wget)\b/i;
const BROWSERS = [
  [/\b(?:Edg|EdgA|EdgiOS|Edge)\//i, 'Edge'],
  [/\b(?:OPR|Opera)\//i, 'Opera'],
  [/\bSamsungBrowser\//i, 'Samsung Internet'],
  [/\b(?:Firefox|FxiOS)\//i, 'Firefox'],
  [/\b(?:Chrome|CriOS|Chromium)\//i, 'Chrome'],
  [/\bSafari\//i, 'Safari'],
] as const;

function safeReferrer(raw: string | null): string | null {
  if (!raw || raw.length > MAX_REFERRER_LENGTH) return null;
  const url = URL.parse(raw);
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return null;
  const referrer = `${url.origin}${url.pathname}`;
  return referrer.length <= MAX_REFERRER_LENGTH ? referrer : null;
}

function deviceFor(userAgent: string): string {
  if (/\b(?:iPad|Tablet)\b/i.test(userAgent) || (/\bAndroid\b/i.test(userAgent) && !/\bMobile\b/i.test(userAgent))) return 'Tablet';
  if (/\b(?:Mobile|iPhone|iPod|Android|Windows Phone)\b/i.test(userAgent)) return 'Mobile';
  return /\b(?:Windows|Macintosh|Linux|CrOS)\b/i.test(userAgent) ? 'Desktop' : 'Unknown';
}

function snapshotVisit(req: Request, response: Response, peerIp: string | null): VisitInput | null {
  if (req.method !== 'GET') return null;
  const mediaType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (response.status !== 304 && (response.status !== 200 || mediaType !== 'text/html')) return null;

  const path = new URL(req.url).pathname;
  if (path.length > MAX_PATH_LENGTH) return null;
  const userAgent = (req.headers.get('user-agent') ?? '').slice(0, MAX_USER_AGENT_LENGTH);
  if (BOT.test(userAgent) || sessionEmail(req) !== null) return null;

  return {
    ip: peerIp === null ? null : normalizeIp(peerIp),
    path,
    referrer: safeReferrer(req.headers.get('referer')),
    userAgent,
    language: resolveLang(req),
    browser: BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? 'Unknown',
    device: deviceFor(userAgent),
  };
}

export class VisitRecorder {
  private readonly queue: VisitInput[] = [];
  private active = 0;

  constructor(
    private readonly repository: Pick<VisitsRepository, 'record' | 'setGeography'>,
    private readonly lookup?: (ip: string) => Promise<VisitGeography | null>,
  ) {}

  observe(req: Request, response: Response, peerIp: string | null): void {
    if (this.active + this.queue.length >= MAX_PENDING) return;
    const visit = snapshotVisit(req, response, peerIp);
    if (!visit) return;
    this.queue.push(visit);
    this.drain();
  }

  private drain(): void {
    while (this.active < MAX_CONCURRENT) {
      const visit = this.queue.shift();
      if (!visit) return;
      this.active++;
      setImmediate(() => void this.write(visit));
    }
  }

  private async write(visit: VisitInput): Promise<void> {
    try {
      const id = await this.repository.record(visit);
      await this.enrich(id, visit.ip);
    } catch {
      console.warn('Visits: record failed');
    } finally {
      this.active--;
      this.drain();
    }
  }

  private async enrich(id: number, ip: string | null): Promise<void> {
    if (!this.lookup || ip === null || normalizeRoutableIp(ip) === null) return;
    try {
      const geography = await this.lookup(ip);
      if (geography) await this.repository.setGeography(id, geography);
    } catch {
      console.warn('Visits: enrichment failed');
    }
  }
}
