# Admin Visitor Analytics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an owner-only Visits section with traffic estimates and a 30-day technical visit journal.

**Architecture:** Observe completed public SSR responses in Bun without waiting for analytics. Store visits and daily totals in PostgreSQL, enrich visits asynchronously, and render the overview and filtered journal behind the existing Admin access check.

**Tech Stack:** Bun, TypeScript, PostgreSQL, Drizzle, Caddy, server-rendered HTML, Tailwind, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-11-admin-visitor-analytics-design.md`

## Global Constraints

- Keep Projects at `/admin`; introduce `/admin/visits`. Admin remains owner-only, English, `no-store`, `noindex`, and without page transitions.
- Keep detailed records for 30 days and non-identifying daily totals for 12 calendar months. No backfill, visitor accounts, tracking cookie, or browser beacon.
- Enable new collection only with `VISITS_ENABLED=1` in any mode; publish the public notice before enabling it in production. Paused collection skips visitor IP extraction and GeoIP but keeps Admin reads and retention maintenance.
- Eligible public HTML GETs returning `200` or `304` count, including speculative loads; signed owner traffic and obvious bots do not. The metric is a server-observed page load, not proof of attention.
- Only a server-side GeoIP lookup may disclose the visitor IP to a third party. No paid provider, public analytics, SSH or Pantheon access, or new analytics credential in v1. A future Pantheon reader can use the same read model without direct DB access.
- All dates in the board use UTC. Summary windows are today so far and the current UTC date plus the preceding 6 or 29 dates; online now uses a rolling five minutes. Chart and breakdowns cover the 30-date window; journal filters never change the overview.
- Work in the existing isolated worktree. No production access, deploy, Admin mutations during browser checks, or AI calls. When needed, prepend `$HOME/.bun/bin` to `PATH`.

## Review Focus

- Cache hits must count without changing the original `304`; an unrelated HTML fragment must not count (Task 2).
- A spoofed incoming proxy header cannot change the IP recorded or sent to GeoIP; a missing trustworthy IP must not turn into a fake identity (Task 2).
- A failure between aggregating and deleting must leave the raw records intact; repeated or concurrent maintenance must not lose or double count traffic (Task 1).
- Untrusted referrers and User-Agents must never become markup or links that fetch third-party resources; deny reads before any query, including on an expired session (Task 4).
- A burst, provider timeout, or `429` must not delay public responses, grow an unbounded queue, or repeatedly send the same IP (Tasks 2–3).

---

### Task 1: Persist visits, serve reads, and expire records

**Files:** `packages/core/db/schema.ts`, `packages/core/drizzle/migrations/`, `packages/core/index.ts`; create `packages/core/visits/visits.repository.ts`, `packages/core/tests/visits.repository.test.ts`. Keep DB-only schema and query helpers private.

**Produces:** `VisitsRepository(Db)` with `record(input: VisitInput): Promise<number>`, `setGeography(id: number, geography: VisitGeography): Promise<void>`, `getOverview(now: Date): Promise<VisitsOverview>`, `listJournal(filter: VisitsJournalFilter, now: Date): Promise<VisitsJournalPage>`, and `rollupAndPrune(now: Date): Promise<void>`. Export consumer types via `@bg/core`.

- `VisitInput`: `ip: string | null`, `path: string`, `referrer: string | null`, `userAgent: string`, `language: 'en' | 'ru'`, `browser: string`, `device: string`. PostgreSQL assigns ingestion time; IP is a canonical IPv4/IPv6 address or null.
- `VisitGeography`: `country: string | null`, `city: string | null`. The journal returns each visit's input, `id`, `visitedAt: Date`, and geography.
- `VisitsJournalFilter`: optional `from` and `to` inclusive UTC dates (`YYYY-MM-DD`), exact `ip`, exact `path`, and a positive `page` (default 1). `VisitsJournalPage` returns `rows`, `total`, `page`; 25 rows ordered by `visitedAt DESC, id DESC`, with out-of-range pages clamped.
- `VisitsOverview`: `today`, `last7Days`, `last30Days` each `{ views: number; visitors: number }`; `onlineNow: number`; `daily` with `date`, `views`, `visitors`; `paths`, `sources`, `languages`, `devices` as `{ label: string; views: number }[]`. Do not chart dates before the first retained evidence of collection as measured zeros. Sources group by referrer origin; omit credentials, fragments and raw referrer paths from long-lived totals, and bucket IP-literal origins rather than retaining them.

- [ ] **Red:** Add focused tests for same pair on two dates counting once in cards and once *per day* in the chart, null IP counting only as a view, midnight and five-minute boundaries, journal inclusivity and tie ordering, and expired rows unavailable even if cleanup has not run. In disposable PostgreSQL, create data across the first expiry boundary; assert the full day rolls up exactly once while only expired rows are deleted. Exercise rerun, concurrent runs, interruption after rollup SQL (transaction must roll back), and 12-calendar-month aggregate expiry. Keep SQL tests opt-in with `VISITS_TEST_DATABASE_URL`; provision an isolated schema/database and refuse destructive operations on a non-test database.
- [ ] **Verify red:** Run `VISITS_TEST_DATABASE_URL=<disposable-test-url> bun test packages/core/tests/visits.repository.test.ts`; observe failures for the missing repository/behavior before implementation.
- [ ] **Implement:** Add raw and daily tables and generate SQL, journal and snapshot with `bun run db:generate`. Index journal ordering and exact IP/path filters. Raw reads use `visited_at >= now - 30 days`; the calendar summary fits inside that boundary. In one serialized maintenance transaction, finalize the **full UTC day** for each day touched by the raw cutoff before deleting any expired rows, including the partially expired boundary day. Finalized daily totals are immutable on retry; do not aggregate a partially deleted day again. Atomically prune detailed rows past the cutoff and daily totals older than 12 calendar months. Daily totals contain counts only, without IP, User-Agent or pair identifiers.
- [ ] **Verify green:** Run the same focused command against a fresh migrated test DB and repeat against an already migrated one. Confirm the normal `bun run test` remains DB-independent and `bun run lint:boundaries` passes.

### Task 2: Observe public requests and schedule maintenance

**Files:** Modify `apps/site/server.ts`, `apps/site/app-container.ts`, `infra/compose.yml`; create `apps/site/site-fetch.ts`, `apps/site/site-fetch.test.ts`, `apps/site/visits/visit-recorder.ts`, `apps/site/visits/visit-recorder.test.ts`, `apps/site/visits/visit-maintenance.ts` and its test.

**Consumes:** `VisitsRepository` write methods, `sessionEmail(req)` from the public core entry point, existing `resolveLang(req)` and existing public SSR handlers. **Produces:** `createSiteFetch(deps)` preserving fallback dispatch; `VisitRecorder.observe(req: Request, response: Response, peerIp: string | null): void`; `startVisitMaintenance(repository, hooks?): () => void`. Recorder accepts an optional `(ip: string) => Promise<VisitGeography | null>` for Task 3; omit it in this task.

- [ ] **Red:** Assert that the public dispatcher passes eligible static and Project responses to the recorder once and returns the original response, including a real production-mode static `304`. Assert skips for `/cv` redirects, Admin, API HTML fragments, static, health, HEAD, hidden/unknown paths, bots and signed owner sessions. Test an unresolved/throwing writer cannot change the HTTP result, and a pending maintenance run does not overlap another tick. Use controllable dependencies instead of real network or wall-clock sleeps.
- [ ] **Verify red:** `bun test apps/site/site-fetch.test.ts apps/site/visits/visit-recorder.test.ts apps/site/visits/visit-maintenance.test.ts` fails for absent behavior.
- [ ] **Implement:** Keep the existing Bun exact routes and extract only its fallback for a testable dispatch seam. Invoke the recorder only in the two public SSR branches after routing. Snapshot and validate metadata before detaching work; cap header/path lengths, strip URL credentials/query/fragment and reject non-HTTP(S) referrers. Use a bounded write backlog, catch write/clock/provider errors without exposing raw metadata in logs, and start non-overlapping maintenance once at boot and hourly. Availability wins if the backlog is full; do not report dropped loads as counted.
- [ ] **Implement proxy boundary:** Keep the Caddyfile unchanged. With no trusted upstream proxies configured, Caddy's default handling replaces client-supplied `X-Forwarded-For` with the socket peer on both proxy routes, as verified in an isolated Caddy stack. Trust only a single valid XFF address and only in the documented production topology where Bun is not published and Caddy is the sole ingress. Missing, invalid, or multi-value XFF produces a null visit IP. When serving directly, use the socket peer and ignore all forwarded headers. Keep existing rate-limit behavior unchanged. Test spoofed headers in local mode, multi-value/invalid proxy input, and valid IPv4/IPv6.
- [ ] **Verify green:** Re-run focused tests plus `bun test apps/site/site.test.ts apps/site/project/project.controller.test.ts`. Existing route, cache and motion assertions remain unchanged.

### Task 3: Add optional external GeoIP enrichment

**Files:** Create `apps/site/visits/geo-ip.ts` and `geo-ip.test.ts`; modify `apps/site/app-container.ts` after Task 2, `infra/site.env.example`, and `infra/DEPLOYMENT.md`.

**Produces:** `createGeoIpLookup(deps?): (ip: string) => Promise<VisitGeography | null>`. Wire it only when both `VISITS_ENABLED=1` and `VISITS_GEOIP_ENABLED=1`; default off. After a successful raw insert, enrich only the stored record and never await enrichment in the public handler.

- [ ] **Red:** With injected `fetch` and time, assert no calls for disabled mode, malformed addresses, or private/reserved/non-routable IPv4 and IPv6 (including IPv4-mapped addresses). Assert concurrent same-IP calls share one fetch; success, missing city, timeout, malformed JSON, negative cache, quota and `429` cooldown all have bounded effects. In recorder tests verify enrichment errors still preserve the inserted visit.
- [ ] **Verify red:** `bun test apps/site/visits/geo-ip.test.ts apps/site/visits/visit-recorder.test.ts` fails for missing behavior.
- [ ] **Implement:** Use `GET https://free.freeipapi.com/api/v1/json/{ip}` over HTTPS and read `countryName` and `cityName` as bounded strings. Use a one-second timeout, do not follow redirects, cache positives for one hour and failures briefly, bound cache size and concurrent requests, and stay below the documented 10 requests/10 seconds and 60/minute per egress IP. Respect `Retry-After` or use a short cooldown; do not enqueue retries. Send no User-Agent copied from the visitor, no path, and no referrer.
- [ ] **Document activation gate:** [API](https://freeipapi.com/docs/api-reference/get-ip-info), [rate limit](https://freeipapi.com/rate-limit), [caching example](https://freeipapi.com/blog/posts/how-to-use-freeipapi-in-your-rust-project-with-caching), [terms](https://freeipapi.com/terms), [privacy](https://freeipapi.com/privacy). In-memory cache is supported by the example; 30-day storage of returned geography and provider handling of submitted visitor IPs are not expressly confirmed. Before enabling production lookup, confirm terms and applicable disclosure requirements; document what is sent and the possibility that the provider logs requests. Keep the executable integration testable with fakes but send no visitor IPs in validation.
- [ ] **Verify green:** Run the same focused test command. Assert disabled mode needs no key and makes zero lookups.

### Task 4: Add the Visits section to Admin

**Files:** Create `apps/site/admin/admin-visits.controller.ts`, `apps/site/admin/admin-visits.controller.test.ts`, shared `apps/site/admin/admin-page.ts`, `apps/site/components/admin/navigation.html`, `apps/site/components/admin/visits.html`, `apps/site/components/admin/visits-journal.html` and `apps/site/tests/admin-visits.browser.ts`; modify `apps/site/admin/admin.controller.ts`, `apps/site/components/admin/page.html`, `apps/site/server.ts`, `apps/site/app-container.ts` after Tasks 2–3. Own Visits-specific markup/styles; leave the Projects editor body intact.

**Consumes:** `Pick<VisitsRepository, 'getOverview' | 'listJournal'>`, `ProjectAccessResolver`, existing Admin document preset, and the shared Admin login/logout flow. **Produces:** `AdminVisitsController.page(req): Promise<Response>` on `GET`/`HEAD /admin/visits`; `AdminVisitsController.journal(req): Promise<Response>` on `POST /admin/visits` as a read-only journal fragment. No public JSON API.

- [ ] **Red:** Verify the initial GET and journal read authorize before any repository call, HEAD is bodyless and does not query data, and expired/denied callers never receive rows. Check `no-store` and `noindex`; check malformed, cross-origin and oversized journal requests; check hostile referrer/User-Agent values render escaped text. Verify valid exact filters, journal-empty vs read-error states, and that raw IP filter values are not in URLs or browser storage. Browser fixture: switch Projects ↔ Visits, apply/clear filters, page with keyboard, open/close details, check mobile wrapping and focus and confirm the overview stays unchanged.
- [ ] **Verify red:** `bun test apps/site/admin/admin-visits.controller.test.ts apps/site/admin/admin.controller.test.ts` fails for missing route behavior. Use a loopback controller fixture with seeded fake data for the browser checks, following `apps/site/tests/project-edits.browser.ts`.
- [ ] **Implement authorization and journal:** Reuse the Admin shell, login and denial rendering without changing permission semantics. If the journal's session expires, discard sensitive in-page results and return to existing login flow. Use a same-origin, bounded request body for filters and paging, validate UTC dates/IP/path/page before reads, and return no cacheable sensitive payload. Keep details in the current page's authorized journal rows; no detail API, externally loaded resources, or GET parameters with raw filters.
- [ ] **Implement designer's view:** Add ordinary **Projects** and **Visits** links with `aria-current`. In Visits, render **Today**, **Last 7 days**, **Last 30 days**, **Online now**, an accessible SVG **Daily traffic** chart with a native **Daily counts** disclosure, ranked paths/referrer origins and language/device counts. Render **Visit journal** with **From**, **To**, **IP address**, **Visited path**, **Apply filters**, **Clear filters**, **Previous** and **Next**. Show time, path, IP and location in the row, with a single expandable detail showing all stored fields. Expose status and errors in the affected region, preserve entered inputs on error, keep focus on detail toggles and move it to the results heading on paging. Preserve native keyboard behavior, responsiveness, existing Admin tokens, and distinguish confirmed zero traffic from unavailable data.
- [ ] **Verify green:** Re-run focused Bun tests and include `admin-visits.browser.ts` in the repository browser command. Inspect mobile and desktop DOM state; do not use real visitor data in tests.

### Task 5: Reconcile docs and run final checks

**Files:** `GLOSSARY.md`, `docs/architecture.md`, `apps/site/tests/README.md`, and deployment documentation coordinated with Task 3. No new runtime surface.

- [ ] **Document:** Record the Admin routes, eligibility/estimation, two retention periods, Postgres maintenance, Caddy trust assumption, and GeoIP activation gate. Describe when collection starts, approximate counts, what is sent to the provider, and requirements for public notice and production activation. No Pantheon rollout in this plan.
- [ ] **Verify:** Run `bun run test`, `bun run lint`, `bun run lint:boundaries`, the disposable PostgreSQL migration/integration checks, and `bun run preview` followed by `bun run test:browser`. Check tracked outputs and `git diff --check`; confirm deployment migration files are present and that no real IPs, secrets, or environment files are staged. Report any unavailable local runtime or verification explicitly.

## Execution order and evidence owners

1. Storage first; the storage writer owns schema migration and real PostgreSQL evidence. A GeoIP writer can implement and test the pure lookup module in parallel, without touching shared wiring.
2. The collection writer owns routing, proxy trust, maintenance scheduling and nonblocking-write evidence. The designer owns Admin UI and its controller/browser fixtures; coordinate wiring in `server.ts` and `app-container.ts` only after the collection writer releases those files.
3. The coordinator reconciles the lanes, runs the full checks in one checkout, and records the evidence and open checks. Use path-scoped commits for finished units only if authorized; never share the index between concurrent writers.
