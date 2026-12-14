# Visit journal implementation plan

Implement the [approved design](../specs/2026-12-14-visit-journal-design.md) and [grouping decision](../../adr/0012-estimated-visitors-in-the-journal.md). The working draft already has a raw visit table, filters and a protected POST. Reuse those parts where they fit. This plan covers the remaining work.

## 1. Group and page retained visits

- [x] Extend `packages/core/tests/visits.repository.test.ts` with the design's acceptance examples, equal timestamps, empty results and visits exactly at the retention cutoff. Verify IPv4-mapped IPv6 normalization at the recorder and journal filter boundaries. Use the disposable PostgreSQL procedure in [the test guide](../../../apps/site/tests/README.md#visitor-analytics-checks).
- [x] In `packages/core/visits/visits.repository.ts`, reuse the retained visit predicate and validated filters. Within the filtered set, partition by IP, stored User-Agent and a visit ID only for missing IPs. Compute counts and the newest representative before sorting and paging groups. Read the total and rows from a consistent snapshot.
- [x] Provide bounded history reads for a selected representative visit ID. Resolve the pair server-side inside the same filtered retention window. For unknown IPs restrict the result to that single visit. If the representative expires, allow a refresh. Expose the result types through `packages/core/index.ts`. Preserve the existing counts, rollup and cleanup paths.

## 2. Serve private groups and history

- [x] Extend `apps/site/admin/admin-visits.controller.test.ts` for authorized reads, invalid IDs and filters, denied access, stale groups, failed reads and escaped hostile fields. Keep GET free of raw visits and HEAD free of analytics reads.
- [x] In `admin-visits.controller.ts`, keep the same-origin JSON POST, size limit and access checks for both group and history requests. Validate the history selector and page. Send filters in the body. Return private HTML fragments without exposing errors or placing personal data in URLs.
- [x] In `visits-view.ts`, derive display labels from stored data without changing the saved User-Agent or aggregate categories. Cover iOS, Android, desktop, tablets, reduced model strings, missing versions, absent referrers, partial locations and malformed input. Escape all untrusted text.

## 3. Show the timeline beside Audience

- [x] Update `apps/site/components/admin/visits*.html` to replace the collapsed journal with an automatically loaded timeline below Traffic, aligned with the Audience summary. Keep historical periods free of journal requests. Preserve filters, pagers and retry, and provide keyboard-accessible history with separate paging for long histories.
- [x] Cancel stale requests on new filters, pagination or navigation. Reset expanded history when the result set changes. Purge private data on access loss and page exit. Show the empty state when no detailed visits exist.
- [x] Revise `apps/site/tests/admin-visits.browser.ts` and `ui-refinements.browser.ts` using synthetic visits. Verify automatic loading, unknown IPs, two-day histories, focus, retry, unchanged summaries, access loss, no private URL or storage data, and narrow layouts at 320px.

## 4. Publish the bilingual notice as part of the site

- [x] Register `/privacy` in `apps/site/site.ts`. Add `privacy.html` and `privacy.ru.html` in `apps/site/pages/` and localize the shared footer link through `apps/site/i18n.ts` and `components/footer.html`. Follow [ADR 0003](../../adr/0003-language-is-a-cookie.md) and [ADR 0004](../../adr/0004-russian-pages-are-parallel-fragments.md).
- [x] Cover the disclosed fields, purpose, access, retention, optional FreeIPAPI transfer and possible provider logging in both languages. Verify both renderings, language switching, footer wrapping and no pop-up.
- [x] Record every eligible visit and keep GeoIP off by default. Verify with a stub that GeoIP only receives an eligible normalized public IP after recording and that lookup failure preserves the visit. Keep real provider requests out of tests.

## 5. Verify and hand off

- [x] Reconcile `docs/architecture.md` and `apps/site/tests/README.md` with the implemented behavior. Update the notice link in `infra/DEPLOYMENT.md`. Keep production configuration and the shared preview database unchanged.
- [x] Run `bun run test`, `bun run lint` and `bun run lint:boundaries`. Run the repository tests against disposable PostgreSQL and the browser fixtures with the installed Playwright and Chromium. Verify a populated journal with synthetic data separately from the owner login page.
- [x] Check both languages of the notice locally and review the [GeoIP checklist](../../../infra/DEPLOYMENT.md#optional-geoip-and-privacy).

## Production deployment

- [ ] Review privacy and backup requirements before deployment. Verify both notices on the deployed site.
- [ ] Before enabling GeoIP separately, confirm the provider's current terms, handling of submitted IPs and permission to retain results.
