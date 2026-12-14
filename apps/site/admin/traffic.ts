import type { DailyMetric } from '@bg/core';

const dateLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const historicalDateLabel = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
const dayMs = 86_400_000;
const windowDays = 30;
const pageNames = new Map([
  ['/', 'Home'],
  ['/projects', 'Projects'],
  ['/resume', 'Resume'],
  ['/privacy', 'Privacy'],
]);
const count = (value: number) => value.toLocaleString('en-US');

const periodUrl = (offset: number) => (offset === 0 ? '/admin/visits' : `/admin/visits?offset=${offset}`);
const periodLink = (offset: number | null) => (offset === null ? 'role="link" aria-disabled="true"' : `href="${periodUrl(offset)}"`);

export function trafficPeriod(now: Date, requestedOffset: string | null) {
  const today = Date.parse(now.toISOString().slice(0, 10));
  const cutoff = new Date(today);
  const month = cutoff.getUTCMonth();
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
  if (cutoff.getUTCMonth() !== month) cutoff.setUTCDate(0);

  const maxOffset = Math.floor((today - cutoff.getTime()) / (windowDays * dayMs));
  const offset = requestedOffset && /^\d+$/.test(requestedOffset) ? Math.min(Number(requestedOffset), maxOffset) : 0;
  const last = today - offset * windowDays * dayMs;
  const first = Math.max(last - (windowDays - 1) * dayMs, cutoff.getTime());
  const dates = Array.from({ length: (last - first) / dayMs + 1 }, (_, i) => new Date(first + i * dayMs).toISOString().slice(0, 10));
  return {
    dates,
    current: offset === 0,
    retryUrl: periodUrl(offset),
    previousAttrs: periodLink(offset < maxOffset ? offset + 1 : null),
    nextAttrs: periodLink(offset > 0 ? offset - 1 : null),
  };
}

type PageTraffic = { name: string; path: string; daily: number[]; views: number };

const viewCount = (n: number) => `${count(n)} ${n === 1 ? 'view' : 'views'}`;

function calendarSummary(page: PageTraffic, dates: string[], total: number) {
  const peak = Math.max(...page.daily);
  const peakDay = dates[page.daily.indexOf(peak)];
  const active = page.daily.filter(Boolean).length;
  const percent = total ? (100 * page.views) / total : 0;
  const share = percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`;
  return {
    views: viewCount(page.views),
    scope: `${page.path || 'Sitewide'} · ${share} of page views`,
    activity: `${active} active ${active === 1 ? 'day' : 'days'}`,
    note: peak
      ? `Peak on ${dateLabel.format(new Date(peakDay))} · ${viewCount(peak)}. Blank dates have no views.`
      : 'No page views in this period.',
  };
}

function calendarDays(dates: string[], daily: number[]) {
  const peak = Math.max(...daily);
  const firstColumn = ((new Date(dates[0]).getUTCDay() + 6) % 7) + 1;
  return dates
    .map((day, i) => {
      const date = new Date(day);
      const label = i === 0 || date.getUTCDate() === 1 ? dateLabel.format(date) : date.getUTCDate();
      const state = !daily[i] ? 'empty' : daily[i] === peak ? 'peak' : 'active';
      const column = i === 0 ? ` style="grid-column:${firstColumn}"` : '';
      return `<li data-state="${state}"${column}><time datetime="${day}" aria-label="${historicalDateLabel.format(date)}">${label}</time><b>${count(daily[i])}</b></li>`;
    })
    .join('');
}

export function renderTraffic({ dates, current, previousAttrs, nextAttrs }: ReturnType<typeof trafficPeriod>, rows: DailyMetric[]) {
  const all: PageTraffic = { name: 'All pages', path: '', daily: dates.map(() => 0), views: 0 };
  const pages = new Map<string, PageTraffic>();
  let downloads = 0;
  for (const { day, path, hits, projectName } of rows) {
    const index = dates.indexOf(day);
    if (index < 0) continue;
    if (path === '/resume.pdf') {
      downloads += hits;
      continue;
    }
    const page = pages.get(path) ?? { name: projectName || pageNames.get(path) || path, path, daily: dates.map(() => 0), views: 0 };
    page.daily[index] += hits;
    page.views += hits;
    pages.set(path, page);
    all.daily[index] += hits;
    all.views += hits;
  }

  const pageViews = current ? { today: all.daily[dates.length - 1], last30Days: all.views } : undefined;
  const ranking = [...pages.values()].sort((a, b) => b.views - a.views || a.name.localeCompare(b.name));
  const rangeLabel = current ? dateLabel : historicalDateLabel;
  const report = {
    first: rangeLabel.format(new Date(dates[0])),
    last: rangeLabel.format(new Date(dates[dates.length - 1])),
    previousAttrs,
    nextAttrs,
    downloads: count(downloads),
    ...calendarSummary(all, dates, all.views),
    days: calendarDays(dates, all.daily),
    picker: [all, ...ranking]
      .map((page) => {
        const summary = calendarSummary(page, dates, all.views);
        const data = Bun.escapeHTML(JSON.stringify({ ...summary, daily: page.daily }));
        return `<button type="button" aria-pressed="${page === all}" aria-controls="traffic-calendar" data-calendar="${data}"><span>${Bun.escapeHTML(page.name)}</span><strong>${count(page.views)}</strong></button>`;
      })
      .join(''),
  };
  return { pageViews, report };
}
