# Visit journal grouped by estimated visitor

The owner wants to see what device a visitor used, how they arrived and which pages they viewed. The [original analytics design](2026-12-11-admin-visitor-analytics-design.md) remains the basis for collection, access and retention. This design changes how Admin presents the journal and adds a public privacy notice.

## What the owner sees

On the current period of `/admin/visits`, the owner chose the per-page Traffic calendar and a scrollable Visit journal timeline below it. Load groups automatically. Align the timeline with the Audience summary on desktop and stack the journal first on narrow screens. Keep online, today and 30-day totals and coverage. Omit ranking and daily estimate disclosures. Older traffic periods continue to show anonymous totals only.

Each row shows the IP address, approximate country and city, device, operating system, browser, referrer, matching page view count and most recent visit time in UTC. Include model and version information when available. Use the latest matching visit for the row's descriptive fields. Opening a row shows the matching history, including each visited path, time, referrer, site language, device details and location. The owner can inspect the saved User-Agent. Keep repeated paths as separate events.

Keep the English Admin interface. On narrow screens, present labeled fields without horizontal page scrolling. Row controls must work with a mouse, touch and keyboard and expose their expanded state. Loading, no recorded visits, no filter matches and read failure are distinct states. A failed journal read offers retry and leaves available summaries visible. Anonymous views cannot supply missing history.

## Counting and filtering

The Filters button in the journal header opens a modal dialog and shows the number of active filters. The dialog restores applied values on open. Closing it without applying discards edits. Validation and read errors stay inside the dialog with the previous results intact.

Follow [ADR 0012](../../adr/0012-estimated-visitors-in-the-journal.md). Default to the last 30 days. Intersect the rolling retention window with the selected inclusive UTC dates, exact normalized IP and exact visited path. Apply filters to visits **before** computing counts, last visit, history and pagination. Journal filters leave Traffic and Audience unchanged.

Group across days by the known IP and stored User-Agent pair. Every missing IP gets its own row marked “IP unavailable”. Order groups and history by most recent visit first, breaking time ties by descending visit ID. Page by groups, keeping the existing page size of 25. Label the total as rows because unknown IP rows do not count as estimated visitors. A row count covers detailed page loads only. Anonymous traffic can be higher. Historical daily totals cannot reconstruct a visitor's history.

## Reported details

- Derive phone, tablet or computer, model or family, OS and browser versions from the saved User-Agent where supported. Show “iPhone” when no model is reported and “Android” for a reduced Android model such as `K`. Omit missing estimates from the timeline. Show “Unknown” in the full history. Keep device and browser estimates separate from the grouping key.
- Show the referring site and any available sanitized path. Omit credentials, query strings and fragments. A missing referrer means the source is unknown. A browser can omit the referrer even when someone followed a link.
- Use the existing server-side FreeIPAPI integration for approximate country and city. A failed lookup or a missing or non-routable IP leaves location fields unknown. Reading the journal never triggers a lookup.

## Access, retention and notice

Only the authorized owner can read summaries, groups and history. Preserve the separate metrics permission, English-only Admin, `no-store`, `noindex` and bodyless HEAD. Keep IPs and filters out of URLs and browser storage. Clear private data on navigation or loss of access. Add no analytics cookies, fingerprinting, public analytics endpoint or new persistent visitor identifier.

Keep detailed visits for 30 days and aggregate daily totals for 12 calendar months. Neither raw IPs nor User-Agent strings belong in daily totals. Existing anonymous page and Resume PDF counters remain independent.

Add a footer link labeled “Privacy” or “Конфиденциальность” to `/privacy`. Use the existing language selection for the English and Russian pages. No pop-up. Explain what data the site records, the purpose, who can view it, how the estimate works and the retention periods. Explain that when GeoIP is enabled the server sends the public IP to FreeIPAPI for approximate location, that the provider may log requests and that the site retains the returned country and city with the visit.

The site records detailed visits for eligible page views in every environment. Deploy both versions of the public notice with the site. Follow the [deployment checks](../../../infra/DEPLOYMENT.md#visit-collection-and-privacy) for disclosure, provider terms, handling of submitted IPs, permission to retain results and backup expiry. Only GeoIP requires separate activation.

## Acceptance examples

| Observations | Expected journal |
| --- | --- |
| The same pair visits twice yesterday and three times today | One row with five views, the latest time and five history entries. Filtering to today leaves three. |
| Two of those five visits were to `/resume` | Filtering to `/resume` gives two views and exactly those two entries. |
| Same IP with different User-Agents, or same User-Agent on different IPs | Two rows. |
| Two visits with no known IP and identical User-Agents | Two independent rows, both marked “IP unavailable”, zero estimated visitors. |
| One pair has 40 visits and 25 other pairs have one each | 26 rows across two pages. All 40 visits are reachable from one row. |
| A visit falls outside the rolling window before cleanup runs | Neither the group count nor its history includes the expired visit. |
| A visitor opens the privacy link in Russian, then changes language | The same URL displays the corresponding notice in each language. |
