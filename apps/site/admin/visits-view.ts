import type { VisitsJournalFilter, VisitsJournalPage, VisitsOverview } from '@bg/core';
import { renderComponentTemplate } from '../site';

const esc = Bun.escapeHTML;
const count = (value: number) => value.toLocaleString('en-US');
const language = (value: string) => (value === 'en' ? 'English' : value === 'ru' ? 'Russian' : value);

function dailyTraffic(daily: VisitsOverview['daily'], now: Date) {
  const today = Date.parse(now.toISOString().slice(0, 10));
  const start = today - 29 * 86400000;
  const date = (ms: number) => new Date(ms).toISOString().slice(5, 10);
  const max = Math.max(1, ...daily.map((day) => day.views));
  const x = (day: string) => ((Date.parse(day) - start) / 86400000) * 20 + 10;
  const y = (n: number) => 116 - (112 * n) / max;
  const bars = daily.map((d) => `<rect x="${x(d.date) - 6}" y="${y(d.views)}" width="12" height="${116 - y(d.views)}"/>`).join('');
  const dots = daily.map((d) => `<circle cx="${x(d.date)}" cy="${y(d.visitors)}" r="2.6"/>`).join('');
  const points = daily.map((d) => `${x(d.date)},${y(d.visitors)}`).join(' ');
  const rows = daily
    .map((d) => `<tr><th scope="row">${esc(d.date)}</th><td>${count(d.views)}</td><td>${count(d.visitors)}</td></tr>`)
    .join('');
  return `<section class="visit-section"><div class="visit-section-title"><h2>Daily traffic</h2><p>Last 30 days · UTC</p></div>
    <div class="visit-key"><span>▮ Views</span><span>─●─ Est. visitors</span></div>
    <div class="visit-plot"><div class="visit-plot-scale" aria-hidden="true"><span>${count(max)}</span><span>0</span></div><svg viewBox="0 0 600 120" preserveAspectRatio="none" role="img" aria-label="Daily views and estimated visitors. Exact values are in Daily counts."><g fill="var(--accent)" opacity=".55">${bars}</g><polyline fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" points="${points}"/><g fill="currentColor">${dots}</g></svg></div>
    <div class="visit-axis" aria-hidden="true"><span>${date(start)}</span><span>${date(start + 7 * 86400000)}</span><span>${date(start + 14 * 86400000)}</span><span>${date(start + 21 * 86400000)}</span><span>${date(today)}</span></div>
    <p>Visitors count once per day. Today is still in progress.</p><details class="visit-counts"><summary>Daily counts</summary><table><thead><tr><th>Date (UTC)</th><th>Views</th><th>Est. visitors</th></tr></thead><tbody>${rows}</tbody></table></details></section>`;
}

function ranking(title: string, values: VisitsOverview['paths'], label: (s: string) => string = (s) => s) {
  const max = Math.max(1, ...values.map((v) => v.views));
  return `<section class="visit-section"><div class="visit-section-title"><h3>${title}</h3><span>Views</span></div>${values.length ? `<ol class="visit-ranks">${values.map((v) => `<li><span>${esc(label(v.label))}</span><b>${count(v.views)}</b><i aria-hidden="true" style="width:${(100 * v.views) / max}%"></i></li>`).join('')}</ol>` : '<p>No views in this period.</p>'}</section>`;
}

export function renderOverview(data: VisitsOverview, now: Date) {
  const card = (title: string, pair: VisitsOverview['today']) =>
    `<section><h3>${title}</h3><dl><div><dt>Views</dt><dd>${count(pair.views)}</dd></div><div><dt>Est. visitors</dt><dd>${count(pair.visitors)}</dd></div></dl></section>`;
  return `<section aria-label="Summary"><div class="visit-metrics">${card('Today', data.today)}${card('Last 7 days', data.last7Days)}${card('Last 30 days', data.last30Days)}<section><h3>Online now</h3><strong>${count(data.onlineNow)}</strong><p>Est. visitors in the last 5 minutes.</p></section></div><p class="visit-note">Visitor estimates use IP address and User-Agent. Repeat visits count once per period.</p></section>
    ${data.daily.length ? `${dailyTraffic(data.daily, now)}<section><h2 class="visit-subhead">Last 30 days</h2><div class="visit-rank-grid">${ranking('Popular pages', data.paths.slice(0, 5))}${ranking('Referrer sources', data.sources.slice(0, 5), (s) => (s === 'Direct' ? 'No referrer' : s))}${ranking('Languages', data.languages, language)}${ranking('Devices', data.devices)}</div></section>` : '<p class="visit-empty">No visits recorded yet. Visits appear after a public page is viewed.</p>'}`;
}

export function renderJournal(journal: VisitsJournalPage, filter: VisitsJournalFilter) {
  const { rows, total, page } = journal;
  const filtered = Boolean(filter.from || filter.to || filter.ip || filter.path);
  if (!rows.length)
    return `<p class="visit-empty">${filtered ? 'No visits match these filters.' : 'No detailed visits in the last 30 days.'}</p>`;
  const body = rows
    .map((r) => {
      const time = r.visitedAt.toISOString().slice(0, 19).replace('T', ' ');
      const location = [r.city, r.country].filter(Boolean).join(', ') || 'Unavailable';
      const fields = [
        ['Time (UTC)', time],
        ['Visited path', r.path],
        ['IP address', r.ip],
        ['Referrer', r.referrer || 'No referrer'],
        ['Language', language(r.language)],
        ['Browser', r.browser],
        ['Device', r.device],
        ['Country', r.country],
        ['City', r.city],
        ['User-Agent', r.userAgent],
      ];
      const cell = (label: string, val: string) => `<td><span class="visit-cell-label" aria-hidden="true">${label}</span>${esc(val)}</td>`;
      return `<tr>${cell('Time (UTC)', time)}${cell('Visited path', r.path)}${cell('IP address', r.ip || 'Unavailable')}${cell('Location', location)}<td><button type="button" data-detail aria-expanded="false" aria-controls="visit-${r.id}">Details</button></td></tr><tr id="visit-${r.id}" class="visit-detail" hidden><td colspan="5"><h4>Visit details</h4><dl>${fields.map(([label, val]) => `<div><dt>${label}</dt><dd>${esc(val || 'Unavailable')}</dd></div>`).join('')}</dl><p>Browser and device are estimates.</p></td></tr>`;
    })
    .join('');
  return renderComponentTemplate('admin/visits-journal.html', {
    body,
    range: `Visits ${count((page - 1) * 25 + 1)}–${count((page - 1) * 25 + rows.length)} of ${count(total)}`,
    prev: String(Math.max(1, page - 1)),
    next: String(page + 1),
    prevDisabled: page === 1 ? 'disabled' : '',
    nextDisabled: page * 25 >= total ? 'disabled' : '',
  });
}
