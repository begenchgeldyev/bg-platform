import type { DailyMetric } from '@bg/core';

const dateLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const historicalDateLabel = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
const dayMs = 86_400_000;
const windowDays = 30;
const pageNames = new Map([
  ['/', 'Home'],
  ['/projects', 'Projects'],
  ['/resume', 'Resume'],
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

export function renderTraffic({ dates, current, previousAttrs, nextAttrs }: ReturnType<typeof trafficPeriod>, rows: DailyMetric[]) {
  const daily = dates.map((day) => ({ day, label: dateLabel.format(new Date(day)), views: 0 }));
  const pages = new Map<string, { name: string; views: number }>();
  let downloads = 0;
  for (const { day, path, hits, projectName } of rows) {
    const entry = daily.find((item) => item.day === day);
    if (!entry) continue;
    if (path === '/resume.pdf') {
      downloads += hits;
      continue;
    }
    entry.views += hits;
    const page = pages.get(path) ?? { name: projectName || pageNames.get(path) || path, views: 0 };
    page.views += hits;
    pages.set(path, page);
  }

  const total = daily.reduce((sum, day) => sum + day.views, 0);
  const last = daily[daily.length - 1];
  const pageViews = current ? { today: last.views, last30Days: total } : undefined;
  const peak = Math.max(...daily.map((day) => day.views), 1);
  const ranking = Array.from(pages.entries()).sort(([, a], [, b]) => b.views - a.views || a.name.localeCompare(b.name));
  const rangeLabel = current ? dateLabel : historicalDateLabel;
  const report = {
    first: rangeLabel.format(new Date(daily[0].day)),
    last: rangeLabel.format(new Date(last.day)),
    total: count(total),
    downloads: count(downloads),
    previousAttrs,
    nextAttrs,
    bars: daily
      .map(
        ({ day, label, views }) =>
          `<li${views ? '' : ' class="visit-zero"'}><time datetime="${day}">${label}</time><b>${count(views)}</b><i aria-hidden="true" style="--share:${views / peak}"></i></li>`,
      )
      .join(''),
    ranking:
      ranking
        .map(([path, page]) => {
          const share = total ? (100 * page.views) / total : 0;
          const route = path === page.name ? '' : `<span>${Bun.escapeHTML(path)}</span>`;
          return `<li><div><b>${Bun.escapeHTML(page.name)}</b>${route}</div><div><strong>${count(page.views)}</strong><span>${Math.round(share)}%</span></div><i aria-hidden="true" style="width:${share}%"></i></li>`;
        })
        .join('') || '<li class="text-on-surface-variant">No public pages were viewed in this period.</li>',
  };
  return { pageViews, report };
}
