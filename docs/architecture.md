# Architecture

`begenchgeldyev` is a personal portfolio site with a terminal/hacker aesthetic (dark theme, green accents, scanline animation). It is a Bun workspace: `apps/site` is the server, `packages/core` holds the database, ABAC and DI code.

Visual rules live in [design/tokens.md](./design/tokens.md). Vocabulary lives in [../GLOSSARY.md](../GLOSSARY.md). Decisions and the alternatives they rejected live in [adr/](./adr/).

## Package entry points

Packages under `packages/` expose their root files as public entry points; every subfolder is private. Use those entry points from apps, other packages, and package tests. See [../packages/README.md](../packages/README.md) for the full convention and the copy/delete example template. Run `bun run lint:boundaries` after changing imports or package structure; CI runs it on every pull request and before every deploy.

## Request flow

```
Client → Caddy (SSL termination) → Bun server (port 8613)
```

The single Bun server (`apps/site/server.ts`) handles everything:

1. **API routes** — defined in `Bun.serve({ routes })` with the `/api` prefix applied by `withPrefix()`: `/api/version`, `/api/title`, `/api/projects` (GET, POST), `/api/contributions` (GET), `/api/ask`, `/api/lang`, `/api/auth/login`, `/api/auth/logout`. `/api/projects/:id` PATCH is matched in the `fetch` fallback. The former `/api/views` endpoint no longer records views.
2. **Static assets** (`/public/*`) — served from `apps/site/public/` via `servePublicAsset()`. `/assets/ask-chat.js` is the in-memory client bundle built at startup.
3. **Admin** — `/admin` and `/admin/visits` are exact routes in `Bun.serve({ routes })`, separate from public page rendering and visit collection. The former `/admin/metrics` URL redirects to Visits.
4. **Public HTML pages** — the `apps/site/site-fetch.ts` fallback dispatches Project detail pages to `ProjectController` and static page routes to `renderPage()` in `apps/site/site.ts`. It observes the resulting page responses for visit collection.

Cross-site and non-JSON guards are shared in `apps/site/http/requests.ts`; per-IP rate limiting is in `apps/site/http/rate-limit.ts`.

## Owner login and `/admin`

`POST /api/auth/login` takes `{ secret }`, compares it to `ADMIN_SECRET`, and sets a signed `bg_session` cookie: HttpOnly, SameSite=Lax, 30 days, Secure in production. `ADMIN_SECRET` is both the password and the session signing key, so it must be long and random; changing it logs every session out. Login is rate-limited to 5 attempts per 15 minutes per IP; `POST /api/auth/logout` clears the cookie. Both require JSON. Session code is in `packages/core/auth/session.ts`; the endpoints are in `apps/site/auth/auth.controller.ts`.

Admin is English-only, `no-store` and `noindex`, with no page transitions. Both sections share the login and access-denied views and resolve the existing `projectAccess(req)` decision before reading protected data. The authenticated navigation has two sections:

- **Projects** at `/admin` is the project editor. The Full Brief preview renders the current HTML draft in a sandboxed iframe using the public Project styles. The preview disables links, scripts, form submissions and remote images. Switching views leaves the draft unchanged.
- **Visits** at `/admin/visits` renders the old UTC reports and a Tomsk date picker. The legacy journal POST keeps its inclusive UTC filters. The new browser client posts a summary on load and requests profile and timeline pages only on demand. `POST /admin/visits/report` requires a same-origin JSON request, editor access and permission to read metrics. Responses use `no-store` and `noindex`. Profile IDs, IPs, questions and replies stay out of query strings. The initial HTML contains no timelines.

The owner-only `POST /admin/visits` accepts same-origin JSON up to 8 KiB and returns a private HTML fragment. The request body carries the inclusive UTC date range, exact normalized IP, exact path without query or fragment, and page number. Filters stay out of URLs and browser storage. The browser cancels superseded requests and clears private results on page exit or access loss.

The journal filters retained visits before grouping across days by normalized IP and saved User-Agent. Each missing IP gets a separate row and contributes no estimated visitor. Each page contains up to 25 rows with matching view counts and details from the latest matching visit. History uses a separate pager and a positive `visitId` from that row. The server resolves the visit under the same filters and retention limit, then reads matching visits through that visit's timestamp and ID. Both lists sort newest first with descending ID breaking ties. An expired selection offers a refresh. See [ADR 0012](adr/0012-estimated-visitors-in-the-journal.md), `apps/site/admin/admin-visits.controller.ts` and the templates in `apps/site/components/admin/`.

## Visitor analytics

`site-fetch.ts` observes eligible public GET responses, including HTML 200s and 304s. It excludes owner sessions, recognized bots, Admin, redirects, errors, assets and the privacy notice. A Resume PDF response has a separate counter for both supported filenames, including initial byte ranges. A click and a file response are different measurements. Neither establishes that the visitor read the file. The anonymous writer coalesces increments by path and observation date in a bounded queue. Counts can miss visits during overload, storage outages, restarts or cache hits that never reach Bun.

`PortfolioRepository` owns the new measurements in PostgreSQL. At startup a change in measurement timezone or collection mode opens a segment. Writers use the segment covering the observation timestamp, including after a rollback. Dates use Asia/Tomsk by default. Page rankings count detail responses and the displayed name can fall back to the path. UTC counters remain separate. Existing `daily_metrics`, `visits` and `visit_daily_totals` remain readable through the original UTC reports and expire on their existing schedule. Their IP and User-Agent estimates cannot be merged with profile counts.

`daily_metrics` is the source of the legacy UTC traffic report: UTC date, path and anonymous count. The current report covers 30 UTC dates including today. `?offset=1` shows the preceding 30 dates, and the period links move by one block without overlap. Malformed offsets show the current period; offsets beyond retention show the oldest partial block, starting at the inclusive cutoff of 12 UTC calendar months ago. Historical pages show only anonymous traffic, not the current detailed-visit overview. Traffic totals, PDF counts and the daily calendar use the selected window.

The Traffic calendar starts on Monday and opens on All pages. The server groups counts by path and UTC day, keeping PDF requests separate. Choosing a page updates its share, active days and peak dates in the browser without another request. The footer, Audience and Visit journal remain sitewide. Switching periods resets the calendar to All pages.

Detailed collection requires both switches and a signing secret. An eligible first response issues a signed 30-day HttpOnly cookie and a one-minute reference to a bounded in-memory landing. A same-origin confirmation or subsequent eligible page confirms the browser before storage. Cookie blocking, rapid first visits from several tabs, disabled scripts, worker changes and early exits can leave activity unattributed. The collector stores a derived profile key, normalized IP when known, device and browser details, language, path and source. Optional GeoIP runs after a successful insert. The legacy detailed writer is no longer registered on the server.

`public/activity.js` observes link activations including dynamic Project cards, supported commands, language changes and Terminal panel opens. Foreground time is sampled every 30 seconds, on navigation and on hide. Five idle minutes pause measurement. The report merges overlaps, splits time at date boundaries and starts a new browsing period after 30 minutes. Means include measured samples only. Source preference is a bounded UTM source, external referrer origin, then unknown. The Terminal attaches the latest validated question and server-generated answer or failure outcome to the profile. Earlier client history is never imported as evidence.

Daily intake closes 15 minutes after midnight. An advisory lock serializes writes and rollup. Hourly maintenance finalizes up to seven retained buckets and prunes details independently after 30 days. Read cutoffs apply even during a backlog. Anonymous daily totals expire after 12 calendar months. Distinct estimates over multiple days require retained observations across the range. Closed daily estimates remain separate when the full range is unavailable. Counts of new and returning profiles use the retained lookback only. Summary queries cap detail at 100,000 projected events and suppress estimates if truncated. Profile and timeline reads return up to 25 rows ordered by time and a stable identifier.

## Pantheon

The owner adapter and Admin call the same report service. `POST /api/pantheon/analytics` accepts a version 1 summary, daily, profiles or timeline query with inclusive Tomsk dates. Request bodies are bounded to 4 KiB and responses to 1 MiB. No SQL, model invocation or Admin writes are available through this credential.

Separately, `Operations` records sanitized outcomes in SQLite on the `terminal-operations` volume. Valid requests produce server-side outcome records independent of profile collection. Invalid input, local throttling and cancellations do not open incidents. `GET /api/pantheon/terminal-events` long-polls by generation and sequence. Its journal holds up to 100,000 outcomes for up to 24 hours. An empty `POST /api/pantheon/model-check` reserves one slot per three hours across restarts. It sends only “Reply OK” to the configured Terminal model with a 32-token output limit and a 30-second timeout. Each operation requires its own Bearer credential. See [activation and rollback](../infra/DEPLOYMENT.md#pantheon) and the [design](superpowers/specs/2026-12-14-pantheon-analytics-design.md).

## SSR

`apps/site/site.ts` is the templating engine. It owns:

- **`PAGE_CONFIGS`** — maps URL paths to page metadata: title per language, active nav, brand link, header Terminal mode, page transitions, selection colours.
- **`renderLayout()`** — assembles the full HTML document: shared `<head>`, header, page fragment, footer, and Terminal panel when the page opts in. The home page instead includes an inline Terminal with the same prompt and emulator.
- **`renderDynamicPage(req, { page, title, contentHtml })`** — owns project/admin document presets, escapes raw title text once, preserves trusted rendered body HTML, and returns session-sensitive `no-store` responses with bodyless HEAD support. Admin always uses English, `noindex`, and no page transitions; project pages follow the language cookie. Controllers supply content, not layout/cache policy. Static `renderPage()` retains separate production language-specific ETags and revalidation.
- **`resolveIncludes()`** — replaces `<!--#include filename.html-->` comments in page HTML with component partials from `apps/site/components/`. Includes are not localized; only the page fragment is.
- **`servePublicAsset()`** — path-safe static file serving with MIME detection.

Page fragments live in `apps/site/pages/` (`*.html` for English, `*.ru.html` for Russian). Component partials live in `apps/site/components/`; `header` and `footer` are rendered by the TypeScript `renderHeader()`/`renderFooter()` functions in `site.ts` from `site-header.html` and `footer.html`.

Resume is canonical at `/resume`, with `/public/Begench-Geldyev-Resume.pdf` as its download. Compatibility is intentional: `/cv` returns a bodyless 308 preserving the search string, the old decoded/encoded `Begench Geldyev(CV).pdf` filename aliases the same asset handler, and terminal `open cv` aliases `open resume`. Internal `cv-*`/`data-cv-*` skill-animation hooks remain unchanged to avoid unrelated styling churn.

## Styling

Tailwind CSS, prebuilt by `bun run css:build` into `apps/site/public/assets/tailwind.css` from `apps/site/tailwind.config.js` and `apps/site/styles/tailwind.css`. The page links the built file; there is no CDN. The whole site is one monospace stack (OpenTUI Mono, then Noto Sans Mono for Cyrillic). Colours, radii, type sizes and motion values are documented in [design/tokens.md](./design/tokens.md).

## AI assistant

The Terminal sends ordinary messages directly to an OpenAI model through AI SDK 7 (`ai`, `@ai-sdk/openai`). `apps/site/ask/` is the server side: `AskController` (registered in `app-container.ts`, routed at `POST /api/ask`) grounds every answer in the Resume text from `pages/resume.html`, refuses cross-site and non-JSON requests, validates the AI SDK UI messages, resends history as plain text, and rate-limits per client IP. `apps/site/client/` is the browser side (AI SDK `AbstractChat`); `server.ts` bundles it with `Bun.build` at startup and serves it from memory at `/assets/ask-chat.js`. Config: `OPENAI_API_KEY` (the feature is off without it), `OPENAI_MODEL` (default `gpt-6.1-sol-fast`), optional `OPENAI_BASE_URL`.

## Contributions

`/projects` lists the owner's public pull requests to other repositories as open, merged, or closed. `apps/site/contributions/` fetches GitHub's issue search (`author:<user> is:pr is:public -user:<user>`), sorts by merge date for merged PRs and creation date otherwise, and caches the result for 30 minutes with an 8-second fetch timeout. `GET /api/contributions` renders the fragment. The section loads on page open, retries once automatically, and keeps its error panel and keyboard focus when a manual retry fails, including a 4xx/5xx response that htmx does not swap. `GITHUB_TOKEN` only raises the search rate limit. Rationale and rejected alternatives: [adr/0011-contributions-fetched-from-github.md](./adr/0011-contributions-fetched-from-github.md).

## Dependency injection

`packages/core/DIContainer.ts` is a hand-rolled singleton DI container. Classes decorated with `@Injectable()` or registered via `container.registerFactory()` are resolved lazily and cached as singletons.

Wiring lives in `apps/site/app-container.ts`. When adding new services, register them there.

## ABAC authorization

The PEP (`pep.ts`) takes the user's email from the signed `bg_session` cookie set by the admin login; there is no user header or client-set cookie.

The enforcement pipeline:

- **PEP** (`pep.ts`) — `canAccess(req, { actions, resource })` resolves the session email, fetches subject attributes and policies, calls the PDP.
- **PDP** (`pdp.ts`) — pure function that evaluates policies against `{ subject, action, resource, resourceAttributes, context }`. Deny-overrides-allow; defaults to deny if no policy matches.
- **PIP** (`pip.ts`) — fetches `users` and `policies` rows from Postgres.

Project writes do not use `enforce()`. Core's configured `projectAccess(req)` resolves the signed identity once and returns `visitor`, `read-only` or `editor`. Visitors skip all policy storage reads; signed sessions use the shared PDP pipeline for `update` on `project`. Admin and `ProjectController` receive that same decision through `apps/site/app-container.ts`. Decisions are never cached across requests. The PIP reuses core's configured `Db`; generic `canAccess()` and retained `enforce()` still evaluate anonymous subjects as viewers rather than applying the project-only fast path. No route uses `enforce()`.

Policies and user roles are stored in the database (`packages/core/db/schema.ts`). Seed the initial owner account and allow-all policy with `bun run db:local` or `bun run db:seed`.

## Database

Drizzle ORM with PostgreSQL. Schema: `projects`, `users` (role enum: owner/editor/viewer), `policies` (effect enum: allow/deny), `daily_metrics`, `visits`, `visit_daily_totals`, `portfolio_segments`, `portfolio_events`, `portfolio_counters` and `portfolio_days`.

Portfolio projects live in the `projects` table and are listed on `/projects`; seed them from `packages/core/db/seed.ts`. Project cards use the uploaded cover image or a plain grid when the image is unavailable. The Owner edits images and tags in `/admin`. Input limits live in `apps/site/project/project-input.ts`. Hidden projects are owner-only: they are left out of the list and the JSON for visitors, and their page returns 404. The seed inserts each project whose name is not in the table yet, so renaming a seeded project in the admin editor makes the next seed run add it again; it also re-inserts the `owner-full-access` policy if it is missing. The deploy applies committed migrations with the new image before it replaces the site container, and it never seeds; to seed production, run `docker compose -f infra/compose.yml exec -T site bun /usr/src/app/packages/core/db/seed.ts` on the VPS. To apply a migration by hand, run `docker compose -f infra/compose.yml run --rm --no-deps -w /usr/src/app/packages/core site bun run db:migrate`.

## Infrastructure

`infra/compose.yml` runs three production services:

- **caddy** — Caddy 2, terminates HTTPS via automatic Let's Encrypt, reverse-proxies to `site:8613`. Config lives in `infra/Caddyfile`.
- **site** — the `apps/site` Bun app, built via `infra/Dockerfile.production` with the repo root as build context so it can install the workspace.
- **postgres** — PostgreSQL 17. `DATABASE_URL` and `ADMIN_SECRET` are injected via `infra/site.env` (untracked; create from `infra/site.env.example`). `POSTGRES_PASSWORD` in `compose.yml` only seeds a brand-new data volume; production's real password exists only in the VPS's `infra/site.env`.

Only Caddy is reachable from outside (80/443). Neither Postgres nor the site publishes a host port: reach the database with `docker compose exec`, never through a public or forwarded port. The site and Postgres talk on the internal `begenchgeldyev-network` bridge.

Enable `VISITS_TRUST_CADDY=1` only in the internal Compose topology, where Caddy is the sole public ingress, has no trusted upstream proxies, and Bun cannot be reached around it. With Caddy's default `X-Forwarded-For` handling, it ignores client-supplied values and forwards its socket peer. Bun accepts exactly one valid forwarded address; a missing, invalid, or multi-address value leaves the visitor IP unknown. Leave the flag unset when serving directly: Bun ignores forwarding headers and uses its socket peer.

`infra/compose.local.yml` is the exception and is local-only: it runs a single Postgres on `127.0.0.1:5433` for development. `bun run db:local` starts it.

## Temporarily disabled features

- Logs is disconnected from the page registry, header navigation and Terminal command, so `/logs` returns 404. Its English/Russian page fragments and translations remain in source for a future re-enable.
