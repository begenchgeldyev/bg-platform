import type { DailyMetric } from '@bg/core';

const dateLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const pageNames = new Map([
  ['/', 'Home'],
  ['/projects', 'Projects'],
  ['/resume', 'Resume'],
]);
const count = (value: number) => value.toLocaleString('en-US');

export function renderTraffic(dates: string[], rows: DailyMetric[]) {
  const daily = dates.map((day) => ({ day, label: dateLabel.format(new Date(day)), views: 0, pdf: 0 }));
  const pages = new Map<string, { name: string; views: number }>();
  let total = 0;
  let downloads = 0;
  for (const { day, path, hits, projectName } of rows) {
    const entry = daily.find((item) => item.day === day);
    if (!entry) continue;
    if (path === '/resume.pdf') {
      entry.pdf += hits;
      downloads += hits;
      continue;
    }
    entry.views += hits;
    total += hits;
    const page = pages.get(path) ?? { name: projectName || pageNames.get(path) || path, views: 0 };
    page.views += hits;
    pages.set(path, page);
  }

  const peak = Math.max(...daily.map((day) => day.views), 1);
  const ranking = Array.from(pages.entries()).sort(([, a], [, b]) => b.views - a.views || a.name.localeCompare(b.name));
  return {
    week: String(dates.length === 7),
    month: String(dates.length === 30),
    first: daily[0].label,
    last: daily[daily.length - 1].label,
    total: count(total),
    downloads: count(downloads),
    bars: daily
      .map(
        ({ label, views }) =>
          `<div class="flex flex-1 items-end h-full bg-surface" title="${label} · ${count(views)} views">
        <span class="w-full bg-primary/80 hover:bg-primary" style="height:${(views / peak) * 100}%"></span>
      </div>`,
      )
      .join(''),
    days: daily
      .reverse()
      .map(
        ({ label, views, pdf }, index) =>
          `<tr class="border-t border-outline-variant/30"><th scope="row" class="py-2 text-left font-normal">${index === 0 ? `Today (${label})` : label}</th><td>${count(views)}</td><td>${count(pdf)}</td></tr>`,
      )
      .join(''),
    ranking:
      ranking
        .map(
          ([path, page]) =>
            `<li class="py-3 border-t border-outline-variant/30">
        <div class="flex justify-between gap-4"><span class="break-all">${Bun.escapeHTML(page.name)}</span><strong>${count(page.views)}</strong></div>
        <div class="flex justify-between gap-4 text-xs text-on-surface-variant mt-1"><span>${Bun.escapeHTML(path)}</span><span>${Math.round((100 * page.views) / total)}%</span></div>
      </li>`,
        )
        .join('') || '<li class="text-on-surface-variant">No public pages were viewed in this period.</li>',
  };
}
