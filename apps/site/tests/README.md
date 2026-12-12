# Site icon runtime checks

The shared head serves static open-eye PNGs without JavaScript. With JavaScript,
only the 32px and 192px links blink after a randomized 4–7-second idle: eyes close
for 150ms, with a 10% chance of a second blink after a 150ms open gap. Hidden tabs
hold closed eyes and cancel timers; returning opens the eyes immediately and
starts a fresh idle. Reduced motion disables timed blinks, including when the
preference changes, but retains visibility-driven states. Closed frames are
preloaded; a failed preload preserves the static open-eye links. The 16px and
opaque Apple touch icons stay static. Browser icon selection and tab-strip repaint
are browser-dependent, so link updates do not guarantee visible animation.

All six site icon image URLs share `?v=portrait-blink-1`, including static hrefs
and runtime open/closed data references. This bypasses older cached portraits so
returning visitors do not blink between different portrait generations. Bump the
version consistently across all six URLs when replacing the portrait assets.

```sh
bun test apps/site/favicon-blink.test.ts
```

These deterministic Bun tests execute the shipped deferred script with controlled
timers, randomness, image preloads, visibility and reduced-motion preferences.
They cover single/double blink timing, cancellation at every phase, stale callbacks,
repeated events, initial hidden/reduced-motion state, preload failure, unrelated
links, and static no-JavaScript markup shared by public pages and admin. They do
not establish actual browser tab-strip repaint or image HTTP availability; those
require separate HTTP checks and real-browser visual acceptance. The 16px icon and
Apple touch icon remain static even when the runtime is enabled.

# Browser checks

Run the site on a free port, then use the existing Playwright and Chromium installation.
These scripts intentionally do not add a workspace dependency or install browsers.

`bun run preview` serves the current checkout on port 8613. `bun run test:browser`
probes `SITE_URL` (default `http://localhost:8613`) and runs every `*.browser.ts`.
The motion checks below use that site; the Admin Visits fixture starts its own
loopback server. The manual form for the site-dependent scripts:

```sh
PORT=8625 bun --watch apps/site/server.ts
export SITE_URL=http://localhost:8625
export PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs
export CHROMIUM_PATH=/usr/bin/chromium
export EVIDENCE_DIR=/tmp/opencode/page-transitions

bun apps/site/tests/motion.browser.ts
bun apps/site/tests/hero.browser.ts
bun apps/site/tests/hero-centering.browser.ts
bun apps/site/tests/hero-directions.browser.ts
bun apps/site/tests/fullscreen.browser.ts
bun apps/site/tests/terminal-panel.browser.ts
```

- `motion`: real native navigation/animation samples, EN/RU desktop/mobile, history,
  language, terminal, reduced motion, links/forms/downloads, admin exclusion.
  The project-list API has an explicit empty fixture because local Postgres is optional.
  Existing missing favicon responses are recorded in the report.
  Unsupported transitions are simulated by ignoring the opt-in CSS rule, **not** by
  claiming that current Chromium is an unsupported browser.
- `hero`: actual scrambling, keyboard/mouse, persistent Escape pause, hover/focus,
  rapid requests, stable layout, real offscreen and pagehide/BFCache lifecycle,
  reduced motion and static no-JS fallback. The hidden-tab event boundary is synthetic
  because headless Chromium does not reliably reproduce tab visibility.
- `hero-centering`: visible text-run centers and unchanged height for both titles at
  320/390/768/1440px in both locales.
- `hero-directions`: timestamped real frames/widths for both directions and CDP PNG
  frame captures. This avoids requiring Playwright's optional video encoder.
- `fullscreen`: real Fullscreen API entry/restore, Escape/Enter/Space, desktop/touch
  emulation, focus/scroll, Tab completion, unsupported and rejected-request boundaries.
- `terminal-panel`: public header launcher, dock focus and transcript retention, touch
  layout, native fullscreen and viewport fallback, and close during expansion. It blocks AI requests.

Screenshots/JSON stay in `EVIDENCE_DIR`, never in the repository. Transition frame
screenshots pause the actual CSS animations at 0/70/160ms; a separate unpaused run
asserts intermediate opacity/movement and normal completion. Hero PNG frames use
the real running animation, not substituted text or slowed production timers.

# Visitor analytics checks

Run the focused Bun tests from the repository root. They probe anonymous page
and Resume PDF counting, completed public responses (including `304`), paused
detailed collection without IP extraction, proxy trust, nonblocking writes,
maintenance scheduling, and Admin access. Controller tests verify that GET shows
escaped Audience aggregates, omits Countries when none are known, and does not
read or expose raw visits. The authorized journal POST contract still works.
GeoIP uses stubbed fetch; the tests do not contact the provider:

```sh
bun test apps/site/site-fetch.test.ts apps/site/app-container.test.ts apps/site/visits/ apps/site/admin/admin-visits.controller.test.ts
```

Detailed capture is off by default, including in local preview. Anonymous counts
continue with detailed capture off. To exercise detailed collection with recorded visits,
run a separate local site against a migrated disposable database with
`VISITS_ENABLED=1`, `VISITS_GEOIP_ENABLED=0`, and `VISITS_TRUST_CADDY` unset for
direct access. Use synthetic requests; do not enable recording against the shared
preview database.

The SQL integration test applies committed migrations and truncates `visit_daily_totals`,
`visits` and `daily_metrics` before each case. Run it only against disposable
PostgreSQL, never preview's database or production. It is skipped unless
`VISITS_TEST_DATABASE_URL` is set and requires `127.0.0.1`, a port other than
5432/5433, and a matching test database and role named `visits_test` (or
`visits_test` with underscore-delimited suffixes).
For example, with Docker and the PostgreSQL 17 image:

```sh
(
  set -eu
  db="bg-visits-test-$$"
  docker run --rm -d --name "$db" -p 127.0.0.1::5432 \
    -e POSTGRES_USER=visits_test -e POSTGRES_DB=visits_test \
    -e POSTGRES_PASSWORD=disposable-visits-test postgres:17-alpine \
    -c timezone=America/Los_Angeles
  trap 'docker stop "$db" >/dev/null' EXIT
  for attempt in $(seq 1 30); do
    docker exec "$db" pg_isready -h 127.0.0.1 -U visits_test -d visits_test && break
    [ "$attempt" -lt 30 ] || exit 1
    sleep 1
  done
  bind=$(docker port "$db" 5432/tcp)
  url="postgres://visits_test:disposable-visits-test@127.0.0.1:${bind##*:}/visits_test"
  DATABASE_URL="$url" bun run db:migrate
  DATABASE_URL="$url" bun run db:migrate
  VISITS_TEST_DATABASE_URL="$url" bun test packages/core/tests/visits.repository.test.ts
)
```

The migration probe checks that the committed migrations apply and can rerun.
The repository tests check UTC windows in a non-UTC database session, journal
filters and ordering, deduplication, transactional rollup and retry, and expiry
of anonymous page and PDF counts. All rows in these checks are synthetic.

Run the Admin Visits browser fixture on its own without preview or PostgreSQL:

```sh
PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs CHROMIUM_PATH=/usr/bin/chromium \
  bun apps/site/tests/admin-visits.browser.ts
```

It binds to `127.0.0.1` on an ephemeral port, uses synthetic repositories and an
injected access decision, and blocks off-origin requests and methods other than
GET and HEAD. It checks Projects/Visits navigation, 30-day traffic charts,
rankings and totals, and keyboard navigation across traffic periods and their
boundaries. On the current period it checks Audience estimates and ranks for
referring sites, countries, devices, browsers and site languages using fictional
traffic, along with keyboard disclosure of daily estimates. Historical and
paused empty views omit Audience. It also checks narrow viewport overflow,
populated paused state, denied metrics, and login and access-denied views. The
journal is neither rendered nor read.
The fixture does not test production routing, authentication, PostgreSQL, or any
live provider request; it makes no Admin mutations.
