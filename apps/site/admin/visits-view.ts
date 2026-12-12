import type { VisitsJournalFilter, VisitsJournalPage, VisitsOverview } from '@bg/core';
import { renderComponentTemplate } from '../site';

const esc = Bun.escapeHTML;

const count = (value: number) => value.toLocaleString('en-US');
const language = (value: string) => (value === 'en' ? 'English' : value === 'ru' ? 'Russian' : value);

function visitorTrend(daily: VisitsOverview['daily'], now: Date) {
  const today = Date.parse(now.toISOString().slice(0, 10));
  const start = today - 29 * 86400000;
  const date = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const max = Math.max(1, ...daily.map((day) => day.visitors));
  const x = (day: string) => ((Date.parse(day) - start) / 86400000) * 20 + 10;
  const y = (n: number) => 116 - (112 * n) / max;
  const dots = daily
    .map((d) => `<circle cx="${x(d.date)}" cy="${y(d.visitors)}" r="3.5"><title>${esc(d.date)}: ${count(d.visitors)}</title></circle>`)
    .join('');
  const points = daily.map((d) => `${x(d.date)},${y(d.visitors)}`).join(' ');
  const rows = daily.map((d) => `<tr><th scope="row">${esc(d.date)}</th><td>${count(d.visitors)}</td></tr>`).join('');
  return `<section class="visit-trend"><div class="visit-section-title"><h3>Daily estimated visitors</h3><p>Last 30 days · UTC</p></div>
    <div class="visit-plot"><div class="visit-plot-scale" aria-hidden="true"><span>${count(max)}</span><span>0</span></div><svg viewBox="0 0 600 120" preserveAspectRatio="none" role="img" aria-label="Daily estimated visitors from detailed visits. Exact estimates are in Daily visitor estimates."><polyline fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" points="${points}"/><g fill="currentColor">${dots}</g></svg></div>
    <div class="visit-axis" aria-hidden="true"><span>${date(start)}</span><span>${date(start + 7 * 86400000)}</span><span>${date(start + 14 * 86400000)}</span><span>${date(start + 21 * 86400000)}</span><span>${date(today)}</span></div>
    <p>Today so far: <b>${count(daily[daily.length - 1].visitors)}</b>. Each visitor counts once per day.</p><details class="visit-counts"><summary>Daily visitor estimates</summary><table><thead><tr><th scope="col">Date (UTC)</th><th scope="col">Est. visitors</th></tr></thead><tbody>${rows}</tbody></table></details></section>`;
}

function ranking(title: string, values: VisitsOverview['sources'] = [], label: (s: string) => string = (s) => s) {
  if (!values.length) return '';
  const max = Math.max(1, values[0].views);
  const rows = values
    .slice(0, 5)
    .map(
      ({ label: name, views }) =>
        `<li><span>${esc(label(name))}</span><b>${count(views)}</b><i aria-hidden="true" style="width:${(100 * views) / max}%"></i></li>`,
    )
    .join('');
  return `<section><div class="visit-section-title"><h4>${title}</h4><span>Views</span></div><ol class="visit-ranks">${rows}</ol></section>`;
}

function audienceRankings(data: VisitsOverview) {
  if (!data.last30Days.views) return '<p class="visit-empty">No detailed visits in this period.</p>';
  const groups = [
    ranking('Referring sites', data.sources, (source) => (source === 'Direct' ? 'No referrer' : source)),
    ranking('Countries', data.countries),
    ranking('Devices', data.devices),
    ranking('Browsers', data.browsers),
    ranking('Site languages', data.languages, language),
  ].join('');
  if (!groups) return '';
  return `<section><div class="visit-section-title visit-subhead"><h3>Top 5 by page views</h3><span>Last 30 days · UTC</span></div>
    <p>These counts use detailed visits only. Repeat views count separately.</p>
    <div class="visit-rank-grid">${groups}</div></section>`;
}

type PageViews = { today: number; last30Days: number };

export function renderDetailedVisits({
  data,
  pageViews,
  capturePaused,
  now,
  retryUrl,
}: {
  data: VisitsOverview | undefined;
  pageViews: PageViews | undefined;
  capturePaused: boolean;
  now: Date;
  retryUrl: string;
}) {
  if (capturePaused && data?.last30Days.views === 0) return '';
  const overview = data
    ? renderOverview(data, now, pageViews)
    : `<p role="alert" class="visit-error">Couldn’t load the detailed visit summary. <a href="${esc(retryUrl)}">Try again</a></p>`;
  return `<section class="visit-section visit-detailed">
    <div class="visit-section-title"><h2>Audience</h2>${capturePaused ? '<p class="visit-note">Detailed visit capture is paused.</p>' : ''}</div>
    <div id="visit-overview">${overview}</div>
  </section>`;
}

function renderOverview(data: VisitsOverview, now: Date, pageViews?: PageViews) {
  const card = (title: string, visitors: number, views?: number) =>
    `<section><h3>${title}</h3><dl>${views === undefined ? '' : `<div><dt>Page views</dt><dd>${count(views)}</dd></div>`}<div><dt>Est. visitors</dt><dd>${count(visitors)}</dd></div></dl></section>`;
  return `<section aria-label="Summary"><div class="visit-metrics">${card('Today', data.today.visitors, pageViews?.today)}${card('Last 30 days', data.last30Days.visitors, pageViews?.last30Days)}<section><h3>Online now</h3><strong>${count(data.onlineNow)}</strong><p>Est. visitors in the last 5 minutes.</p></section></div><p class="visit-note">Each known IP address and User-Agent pair counts as one estimated visitor per period (UTC).</p></section>
    ${data.daily.length ? visitorTrend(data.daily, now) : ''}
    ${audienceRankings(data)}`;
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
