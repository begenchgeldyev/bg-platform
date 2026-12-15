# Portfolio analytics and Pantheon implementation plan

[Approved design and acceptance cases](../specs/2026-12-14-pantheon-analytics-design.md) · [Site architecture](../../architecture.md) · [Test environments](../../../apps/site/tests/README.md)

This plan spans the portfolio and the active Pantheon repository. The website owns collection, reports and Terminal outcomes. Pantheon owns the private Zeus adapter, external checks and Telegram delivery. The local implementation uses PostgreSQL events to derive browsing periods and grouped conversations. The monitor runs independent workers in one supervised process. Zeus uses typed reads and Russian question patterns. No live services have been activated.

A checked item has local evidence. Open items include partially exercised requirements as well as release conditions. See the [deployment gates](../../../infra/DEPLOYMENT.md#pantheon).

| Capability | Local evidence | Before production |
| --- | --- | --- |
| Reports and retention | Disposable PostgreSQL, separate UTC segments after rollback, two closed days, delayed events, expiry and catch-up | Verify backups and coverage through replacement. Test storage faults under load |
| Profile collection | Cookie confirmation, mode matrix, keyboard activation, synthetic mobile Admin and hostile transcript rendering | Review notices, consent, data destinations and retention. Keep GeoIP off pending separate approval |
| Alerts | Local site catalog checks, SQLite restart, replay into the Python consumer and one simulated opening and recovery | Confirm independent host, gateway and actual delivery path under host loss |
| Scheduled probe | Eight slots with duplicate ticks and a mock AI SDK stream with no tools or system prompt | Validate provider budget and service credentials |
| Private reads | Local browser to PostgreSQL to owner adapter, denied peer, follow-up, redacted quote and forwarded result | Prove live-version ingress, delivery, logs and restored backup isolation using a fictional marker |

The browser suite currently has failures in hero focus, gallery, Project header colors and gaze tracking. Those four tests also fail on the original checkout. The new portfolio browser fixture passes separately. The encrypted backup fixture exercises general recovery only.

## 1. Agree on fixtures and boundaries

- [ ] Define versioned fixtures shared by both repositories for analytics queries, response coverage, protected profile and turn pages, model-check results and the ordered operational feed. Include a successful empty period, partial collection, expired data, invalid credentials and a cursor gap.
- [ ] Use fictional profiles, fake messages and a frozen Tomsk clock. Write failing tests at public entry points before each change. Treat the acceptance IDs below as release checks.
- [x] Identify the active Pantheon checkout by its OpenClaw Telegram routing and `bin/pantheon_ops`. Inspect any concurrent portfolio integration work for overlapping migrations, timer names and endpoints. Preserve unmerged work and agree on a single contract before combining branches.

## 2. Establish the data model and report semantics

Site work in `packages/core/db/schema.ts`, `packages/core/visits/`, `packages/core/db/metrics.ts`, `packages/core/index.ts` and `packages/core/tests/`. Covers B1–B7, E2, F1 and F3–F4.

- [x] Add profile, period, activity, active interval and conversation storage. Provide stable event and turn references, ownership constraints, ordered pagination, reporting coverage and bounded indexes. Keep raw conversation text out of totals.
- [x] Implement Tomsk period calculation with an injected clock. Generate migrations with `bun run db:generate`. Separate legacy UTC and IP-derived measurements from new rows. Preserve all existing data and avoid summing incompatible metrics.
- [ ] Persist ordered coverage segments across rollouts, gaps and rollbacks. Include segment IDs in counter and summary keys. Drain outgoing writers and test two separate UTC segments on one date, boundary events and delayed writes. Version the journal date filters and test both readers around local midnight.
- [ ] Implement one report service for Admin and Zeus. Test distinct, returning and online visitors, anonymous totals, source attribution, active time, Project rankings, comparisons, action sequences and visitor-to-link conversion with a consistent denominator. Handle empty samples, tied rankings and deleted Projects.
- [x] Test one profile across two closed days before and after the first day's details expire. Use retained observations for distinct counts over a range. Both readers must preserve the daily figures and mark an unrecoverable range count unavailable.
- [ ] Extend the existing maintenance transactions and read cutoffs to every new table, including unused identifiers, partial boundary days and orphaned records. Test retry, concurrent rollup, delayed cleanup, 30-day text expiry, month boundaries and 12-month deletion. Limit historical replies to measures the surviving data supports.
- [ ] Split intervals at midnight and serialize each day's closure with intake at 00:15 Tomsk. Keep counter totals separate from profile summaries. Fault-test closure before commit, late events, restart beyond expiry and independent pruning. Prove an incomplete bucket cannot be mistaken for zero or rebuilt from a partial day.
- [ ] Apply migrations twice to disposable PostgreSQL following the [SQL fixture instructions](../../../apps/site/tests/README.md#visitor-analytics-checks). Exercise a database with legacy records as well as an empty database. Never truncate preview or production data.

## 3. Capture browser activity without making page delivery depend on analytics

Site work in `apps/site/site-fetch.ts`, `apps/site/visits/`, `apps/site/client/`, `apps/site/site.ts`, `apps/site/components/`, `apps/site/server.ts` and `apps/site/app-container.ts`. Covers B1–B4, C1–C3 and F2.

- [ ] Replace the legacy page writer with the collection mode matrix. Require both `VISITS_ENABLED` and `VISITS_PROFILES_ENABLED` plus cookie confirmation for detailed writes. Test old-only upgrades, all combinations with GeoIP, pending work after pause, replay, expiry, blocked cookies, 304s, stale cached pages, multiple tabs, owner and bot exclusions and queue saturation. Assert database and GeoIP call counts separately.
- [x] Validate same-origin requests, rate and size limits and known public page and action types. Sanitize UTM labels, destination keys and referrers. Keep trusted-IP extraction and optional GeoIP off the response path. No analytic identifier in shared responses or outbound links.
- [x] Instrument all six categories in the design, including keyboard navigation, htmx-loaded links, new-tab activation, Terminal commands, PDF aliases and the distinction between click and response. Avoid duplicate handlers and duplicate events after navigation. Preserve existing control behaviour and htmx 4 conventions.
- [ ] At the PDF asset response, record one anonymous increment and conditionally link the observed request to the confirmed current period. Test direct requests, missing periods, cancelled navigation, alias, prefetch, HEAD and byte ranges. Reconcile linked and unattributed counts against anonymous totals.
- [ ] Add deterministic tests for foreground intervals, background tabs, idle thresholds, resumed activity, midnight, pagehide and browser history restoration. Check the first and final page of a period and two tabs in the same profile.
- [ ] Publish matching English and Russian privacy information through the shared footer and pre-submit notice in both Terminal placements. Render the correct state when collection is paused. Verify focus order and mobile layout against [design tokens](../../design/tokens.md).

## 4. Capture conversations and detect real failures

Site work in `apps/site/ask/`, `apps/site/client/ask-chat.ts`, `apps/site/components/terminal-emulator.html` and server wiring. Covers A2–A4, A6–A7, D1 and F1.

- [ ] Exercise the existing AI SDK stream with injected models. Persist the latest validated question and server reply exactly once per turn under the confirmed profile. Test history trimming, retransmission, parallel tabs, fabricated client replies, partial output, cancellation, disabled capture and unavailable storage.
- [x] Classify outcomes independently of analytics. Inspect both HTTP and stream completion and distinguish upstream errors from local validation and visitor rate limits. Remove raw provider error logging. Test that protected operational events contain no raw visitor or provider data.
- [ ] Implement replayable, bounded outcome delivery with immediate wakeup, gap reporting and restricted credentials. Verify reporting survives visitor database failure. Expose a separately authenticated fixed check through the configured model client, with no arbitrary prompt or extra context. Inspect the outbound payload with mock fetch, count calls across concurrent requests and restarts and check that normal visitor limits remain intact.
- [ ] Provision the operational SQLite journal in a private persistent site volume in `infra/compose.yml`. Test replacement with the same volume, lost volume and changed generation, disk errors, journal overflow, probe reservations and event ordering. Inspect the journal for prohibited content.

## 5. Extend Admin Visits and provide the owner read API

Site work in `apps/site/admin/`, `apps/site/components/admin/`, new Pantheon HTTP handlers and server tests. Covers D1–D2 and E1–E2.

- [ ] Preserve the current overview, period navigation, access checks and journal filters. Add paginated profile exploration, chronological actions, grouped conversations and distinct missing, failed and expired states. Keep detailed reads on demand. Test keyboard interaction, narrow layouts and hostile content with synthetic data.
- [x] Extend `apps/site/tests/admin-visits.browser.ts` or add a separate loopback fixture for read-only profile POSTs. Keep existing no-write checks intact. Deny unauthorized and cross-origin reads before querying storage. Keep IPs and text out of URLs and caches.
- [ ] Add only bounded typed private reads. Authenticate separately from the owner session and probe. Verify missing, revoked and wrong-scope credentials, malformed filters, cursor replay across queries, partial coverage and safe error responses. Confirm Admin and API totals match the same fixture.
- [x] Run `bun run test`, `bun run lint`, `bun run lint:boundaries` and the [browser suite](../../../apps/site/tests/README.md#browser-checks) from the root. Use disposable fixtures for profile capture and mocked AI and GeoIP. Update the test guide and architecture to describe shipped behaviour.

## 6. Connect Pantheon

Pantheon work in the existing plugin and helper conventions, `bin/pantheon_ops`, `server/`, `gods/zeus/` and fixture tests. Can start from step 1 with test doubles. Covers A1–A7, D2 and E1–E4.

- [ ] Implement an owner-only analytics tool for Zeus with trusted Telegram sender, private destination and agent checks. Scope credentials to the adapter. Test ordinary Russian questions and follow-ups from the design, ambiguous ranges, redirection attempts, quoted visitor instructions, unavailable data, unsupported hand-offs and access by a non-owner agent. No open shell or SQL interface.
- [ ] Validate the gateway with a synthetic marker and a disposable owner turn. Bind each query to one trusted update, recheck before delivery, block alternate outputs and require fresh reads on follow-up. Inspect later turns, quoted messages, traces, sessions, memory and a restored synthetic backup. Keep reads disabled if any isolation check fails.
- [ ] Test forwarded results, quoted replies and ambiguous origins at Telegram ingress before ordinary routing, logging or storage. Verify a denied read cannot pass the original payload to general Zeus and the owner can still ask a clean follow-up. Verify the marker is absent after backup restoration.
- [x] Run the three public targets outside the site every five minutes with one retry after 30 seconds. Check the Projects page, API JSON and htmx fragment together, including false 200 responses and valid empty catalogs. Add the independent three-hour model schedule.
- [ ] Package a supervised long-poll consumer separately from the periodic checker. Commit the cursor, incident evidence and pending notice atomically. Measure the five-second healthy-path limit from classification to first sender attempt. Test gaps, stale successes, duplicate probes and replacement across the commit boundary.
- [ ] Use the existing non-model owner sender with persistent dispatch claims and acknowledgements. Stop at each boundary before and after sending. Check that uncertain sends stay visible without blind retry and that each recovery follows the correct incident. Verify delivery remains independent of model availability.
- [x] Exercise Python helper fixtures and Bun plugin tests under the Pantheon repository instructions. Simulate clocks, site endpoints, OpenClaw and Telegram. Do not copy persona files to live workspaces, install or enable units, send messages or invoke a real model during tests.
- [x] Run both sides against the same contract fixtures and a local stubbed end-to-end scenario. Demonstrate a first failure, single alert, successful recovery, owner follow-up and denial from another chat.

## 7. Prepare rollout and rollback instructions

- [ ] Document configuration and independent switches in both repositories. Review the [existing deployment gates](../../../infra/DEPLOYMENT.md#visit-collection-and-privacy), notice text, consent requirements, backup retention, GeoIP terms, provider handling of conversations and Telegram copies. Confirm safe secret storage, actual owner binding, agent isolation and an independent monitor host. Record unresolved conditions before production activation.
- [ ] Record separate go/no-go evidence for each capability. Verify off-host alerts under simulated site-host loss, the probe's output budget and credentials, both notices and the privacy review for detailed collection, GeoIP provider approval for location, and the isolated gateway plus backup checks for private reads. Keep each unverified capability off. Warn operators that the old flag alone now pauses detailed capture.
- [ ] Stage additive migrations and disabled code. Verify old counters, Admin and the Terminal still work with every new capability disabled. Provision separate revocable credentials through protected configuration. Validate contract versions before enabling consumers.
- [ ] Under separate rollout approval, activate public checks, outcome monitoring, the scheduled model check, eligible collection and owner reads in controlled stages. Verify each from authorized evidence. Never infer that a notification was received from a successful enqueue. Do not deliberately break the live site to test an alert.
- [ ] Rehearse rollback locally. Stop affected consumers and timers, disable new routes, revoke credentials, stop detailed capture and expire the profile cookie. Preserve existing public traffic counters, protected incident evidence, read cutoffs and cleanup for retained data. Resume the prior measurement method in a fresh segment with isolated counters. Avoid destructive rollback migrations. Report any gaps instead of inventing missing history.
