export const DAY = 86400000;
export const PERIOD = 30 * 60000;
export const TOMSK = 'Asia/Tomsk';
export function tomskDay(at: number, zone = TOMSK) {
  return new Date(at + (zone === TOMSK ? 7 * 3600000 : 0)).toISOString().slice(0, 10);
}
export function midnight(day: string, zone = TOMSK) {
  return Date.parse(day + (zone === TOMSK ? 'T00:00:00+07:00' : 'T00:00:00Z'));
}
export type Activity = {
  id: string;
  profile: string;
  at: number;
  kind: 'view' | 'time' | 'action' | 'turn' | 'pdf';
  path: string;
  source?: string;
  language?: string;
  ip?: string | null;
  userAgent?: string;
  referrer?: string | null;
  browser?: string;
  device?: string;
  country?: string;
  city?: string;
  page?: string;
  ms?: number;
  focus?: number;
  control?: string;
  destination?: string;
  conversation?: string;
  question?: string;
  answer?: string;
  outcome?: string;
};
export function ranked(map: Map<string, number>) {
  return Array.from(map, ([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 100);
}
function increment(map: Map<string, number>, key: string, delta = 1) {
  map.set(key, (map.get(key) ?? 0) + delta);
}
type Period = { last: number; source: string; active: number; counted: boolean; edges: Edge[] };
type Page = { visitors: Set<string>; github: Set<string>; activeMs: number; measured: Set<string> };
type Sample = { page: Page; id: string; focus: number };
type Edge = { at: number; sample: Sample; open: boolean };
function creditTime(period: Period) {
  const active = new Set<Sample>();
  let last = 0;
  for (const edge of period.edges.sort((a, b) => a.at - b.at)) {
    if (edge.at > last && active.size) {
      let winner: Sample | undefined;
      for (const sample of active) if (!winner || sample.focus >= winner.focus) winner = sample;
      if (winner) {
        winner.page.measured.add(winner.id);
        winner.page.activeMs += edge.at - last;
        period.active += edge.at - last;
      }
    }
    if (edge.open) active.add(edge.sample);
    else active.delete(edge.sample);
    last = edge.at;
  }
  return period.active;
}
export function activitySummary(events: Activity[], from: number, to: number) {
  const seen = new Set<string>(),
    visitors = new Set<string>(),
    online = new Set<string>();
  const current = new Map<string, Period>(),
    periods = new Set<Period>();
  const sources = new Map<string, number>(),
    downloads = new Map<string, number>(),
    countries = new Map<string, number>(),
    devices = new Map<string, number>();
  const actions = new Map<string, number>(),
    links = new Map<string, number>(),
    pages = new Map<string, Page>();
  const outcomes = new Map<string, number>();
  let returning = 0,
    questions = 0,
    activeMs = 0;
  // A later heartbeat can cover an earlier interval from a second tab.
  const begin = (e: Activity) => e.at - (e.ms ?? 0);
  const ordered = [...events].sort((a, b) => begin(a) - begin(b) || a.at - b.at || Number(b.kind === 'view') - Number(a.kind === 'view'));
  for (const e of ordered) {
    const start = begin(e);
    if (start >= to) continue;
    let period = current.get(e.profile);
    if (!period || start - period.last >= PERIOD) {
      if (e.kind === 'pdf') continue;
      period = { last: start, source: e.source || 'unknown', active: 0, counted: false, edges: [] };
      current.set(e.profile, period);
    }
    period.last = Math.max(period.last, e.at);
    if (e.at < from || (e.kind === 'time' && e.at === from)) {
      seen.add(e.profile);
      continue;
    }
    if (!visitors.has(e.profile) && seen.has(e.profile)) returning++;
    visitors.add(e.profile);
    if (e.at >= to - 300000) online.add(e.profile);
    if (!period.counted) {
      period.counted = true;
      periods.add(period);
      increment(sources, period.source);
    }
    let page = pages.get(e.path);
    if (!page) {
      page = { visitors: new Set(), github: new Set(), activeMs: 0, measured: new Set() };
      pages.set(e.path, page);
    }
    if (e.kind === 'view') {
      page.visitors.add(e.profile);
      if (e.country) increment(countries, e.country);
      if (e.device) increment(devices, e.device);
    }
    if (e.kind === 'time') {
      const sample = { page, id: `${e.profile}:${e.page}`, focus: e.focus ?? start };
      period.edges.push({ at: Math.max(start, from), sample, open: true }, { at: Math.min(e.at, to), sample, open: false });
    }
    if (e.kind === 'pdf') increment(downloads, period.source);
    if (e.kind === 'turn') {
      questions++;
      increment(outcomes, e.outcome ?? 'unknown');
    }
    if (e.kind === 'action') {
      increment(actions, [e.path, e.control, e.destination].filter(Boolean).join(' → '));
      if (e.destination && e.control !== 'language' && (e.control !== 'command' || e.destination.includes('/')))
        increment(links, e.destination);
      if (e.control === 'github' && page.visitors.has(e.profile)) page.github.add(e.profile);
    }
  }
  for (const period of periods) activeMs += creditTime(period);
  const measured = [...periods].filter((p) => p.active > 0).length;
  return {
    visitors: visitors.size,
    returning,
    newVisitors: visitors.size - returning,
    online: online.size,
    periods: periods.size,
    measured,
    activeMs,
    meanMs: measured ? Math.round(activeMs / measured) : null,
    questions,
    outcomes: ranked(outcomes),
    sources: ranked(sources),
    countries: ranked(countries),
    devices: ranked(devices),
    downloads: ranked(downloads),
    actions: ranked(actions),
    links: ranked(links),
    pages: [...pages]
      .map(([path, p]) => ({
        path,
        visitors: p.visitors.size,
        github: p.github.size,
        githubRate: p.visitors.size ? p.github.size / p.visitors.size : null,
        activeMs: p.activeMs,
        measured: p.measured.size,
        meanMs: p.measured.size ? Math.round(p.activeMs / p.measured.size) : null,
      }))
      .sort((a, b) => b.visitors - a.visitors)
      .slice(0, 100),
  };
}
