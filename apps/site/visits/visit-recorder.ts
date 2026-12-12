import type { VisitGeography, VisitInput, VisitsRepository } from '@bg/core';
import { resolveLang } from '../i18n';
import { createTrafficWriter, eligiblePageView, type PublicPageView } from './anonymous-traffic';
import { normalizeIp, normalizeRoutableIp } from './routable-ip';

const MAX_REFERRER_LENGTH = 2048;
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

function snapshotVisit(req: Request, { path, userAgent }: PublicPageView, peerIp: string | null): VisitInput {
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
  private readonly write = createTrafficWriter(async (visit: VisitInput) => {
    const id = await this.repository.record(visit);
    await this.enrich(id, visit.ip);
  }, 'Visits: record failed');

  constructor(
    private readonly repository: Pick<VisitsRepository, 'record' | 'setGeography'>,
    private readonly lookup?: (ip: string) => Promise<VisitGeography | null>,
  ) {}

  observe(req: Request, response: Response, peerIp: string | null): void {
    const page = eligiblePageView(req, response, new URL(req.url).pathname);
    if (page) this.recordPage(req, page, peerIp);
  }

  recordPage(req: Request, page: PublicPageView, peerIp: string | null): void {
    this.write(() => snapshotVisit(req, page, peerIp));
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
