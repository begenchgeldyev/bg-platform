import { JOURNAL_PAGE_SIZE, type VisitHistoryPage, type VisitsJournalFilter, type VisitsJournalPage, type VisitsOverview } from '@bg/core';
import { renderComponentTemplate } from '../site';
import { deviceDetails } from '../visits/user-agent';

const esc = Bun.escapeHTML;

const count = (value: number) => value.toLocaleString('en-US');
const language = (value: string) => (value === 'en' ? 'English' : value === 'ru' ? 'Russian' : value);

const dayLabel = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

type PageViews = { today: number; last30Days: number };

export function renderDetailedVisits({
  data,
  pageViews,
  retryUrl,
}: {
  data: VisitsOverview | undefined;
  pageViews: PageViews | undefined;
  retryUrl: string;
}) {
  const summary = data
    ? renderOverview(data, pageViews)
    : `<p role="alert" class="visit-error">Couldn’t load the detailed visit summary. <a href="${esc(retryUrl)}">Try again</a></p>`;
  return `<aside class="visit-section">
    <div class="visit-section-title"><h2>Audience</h2></div>
    <div id="visit-overview">${summary}</div>
  </aside>`;
}

function renderOverview(data: VisitsOverview, pageViews?: PageViews) {
  const recorded = count(data.last30Days.views);
  const coverage =
    pageViews && data.last30Days.views <= pageViews.last30Days
      ? `Details for ${recorded} of ${count(pageViews.last30Days)} page views`
      : `${recorded} detailed ${data.last30Days.views === 1 ? 'visit' : 'visits'}`;
  const period = (label: string, visitors: number, views?: number) =>
    `<tr><th scope="row">${label}</th><td>${count(visitors)}</td>${views === undefined ? '' : `<td>${count(views)}</td>`}</tr>`;
  return `<div class="visit-live"><strong>${count(data.onlineNow)}</strong><div>Online now<small>Last 5 minutes</small></div></div>
    <table aria-label="Sitewide audience in UTC">
      <thead><tr><th scope="col">Period</th><th scope="col">Est. visitors</th>${pageViews ? '<th scope="col">Views</th>' : ''}</tr></thead>
      <tbody>${period('Today', data.today.visitors, pageViews?.today)}${period('30 days', data.last30Days.visitors, pageViews?.last30Days)}</tbody>
    </table>
    <p>${coverage}</p>`;
}

function pager({ page, total, rows }: VisitHistoryPage, label: string) {
  const offset = (page - 1) * JOURNAL_PAGE_SIZE;
  return renderComponentTemplate('admin/visits-pager.html', {
    range: `${label} ${count(offset + 1)}–${count(offset + rows.length)} of ${count(total)}`,
    prev: String(Math.max(1, page - 1)),
    next: String(page + 1),
    prevDisabled: page === 1 ? 'disabled' : '',
    nextDisabled: offset + rows.length >= total ? 'disabled' : '',
  });
}

function visitTime(date: Date, short = false) {
  const iso = date.toISOString();
  return `<time datetime="${iso}" title="${iso}">${short ? dayLabel.format(date) : iso.slice(0, 10)} <span>${iso.slice(11, 19)}</span></time>`;
}

function locationLabel(visit: VisitHistoryPage['rows'][number]) {
  return [visit.city, visit.country].filter(Boolean).join(', ') || 'Unknown';
}

export async function renderJournal(journal: VisitsJournalPage, filter: VisitsJournalFilter) {
  const filtered = Boolean(filter.from || filter.to || filter.ip || filter.path);
  if (!journal.rows.length)
    return `<p class="visit-empty">${filtered ? 'No visits match these filters.' : 'No detailed visits in the last 30 days.'}</p>`;
  const body = journal.rows
    .map((r) => {
      const { device, os, browser } = deviceDetails(r);
      const location = locationLabel(r);
      const model = device.replace(/^(iPhone|iPod) · Phone$/, '$1');
      const software = [os, browser].filter((value) => value !== 'Unknown').join(' · ');
      return `<li class="visit-entry">
        ${visitTime(r.visitedAt, true)}
        <div class="visit-identity"><b>${esc(r.ip || 'IP unavailable')}</b>${location === 'Unknown' ? '' : `<span>${esc(location)}</span>`}</div>
        <strong class="visit-views">${count(r.views)} ${r.views === 1 ? 'view' : 'views'}</strong>
        <div class="visit-client">
          ${model === 'Unknown' ? '' : esc(model)}
          ${software ? `<span>${esc(software)}</span>` : ''}
          <div>${r.referrer ? `<span>Referrer</span> ${esc(r.referrer)}` : 'No referrer'}</div>
        </div>
        <button type="button" data-detail="${r.id}" aria-expanded="false" aria-controls="visit-${r.id}">History</button>
        <div id="visit-${r.id}" class="visit-detail" hidden>
          <div role="region" aria-label="Visit history" tabindex="-1" data-history></div>
        </div>
      </li>`;
    })
    .join('');
  return renderComponentTemplate('admin/visits-journal.html', { body, pager: await pager(journal, 'Rows') });
}

export async function renderHistory(history: VisitHistoryPage) {
  const [latest] = history.rows;
  if (!latest) return '<p role="status">This visit is no longer available.</p><button type="button" data-refresh>Refresh journal</button>';
  const items = history.rows
    .map((r) => {
      const { device, os, browser } = deviceDetails(r);
      return `<li>
      <div>${visitTime(r.visitedAt)} <b>${esc(r.path)}</b></div>
      <p>Referrer · ${esc(r.referrer || 'Unknown')}</p>
      <p>${esc([language(r.language), locationLabel(r), device, os, browser].join(' · '))}</p>
    </li>`;
    })
    .join('');
  return `<h3>Visit history</h3>
    <p>Device and location are estimates. Some browsers hide the model or version.</p>
    <details><summary>User-Agent</summary><p>${esc(latest.userAgent || 'Unknown')}</p></details>
    <ol>${items}</ol>${await pager(history, 'Visits')}`;
}
