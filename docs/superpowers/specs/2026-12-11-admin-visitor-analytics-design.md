# Admin visitor analytics

## Intent

Consolidate the anonymous site metrics from PR #47 with a private visit journal in Admin, so the owner can inspect both traffic trends and individual visits. Keep existing page and Resume PDF counts. Historical detailed visits cannot be reconstructed; detailed collection starts only when explicitly enabled.

Visitors do not have accounts or names in the site. “Who visited” means technical visit details, not a person's verified identity.

## Owner decisions

- Keep a detailed visit journal, including IP address and User-Agent.
- Keep detailed visits for 30 days and anonymized daily totals for 12 months.
- Use an external GeoIP API for geographic information. Lookups must be cached and must not delay public page responses. A failed lookup leaves the visit without geography rather than losing it.
- Pantheon will read this analytics data in a future integration. That integration is not part of the first version.

## Existing constraints

- The app is a Bun SSR server with Drizzle ORM and PostgreSQL. PR #47 already stores anonymous daily counts in `daily_metrics`.
- `/admin` contains the project editor. The existing `/admin/metrics` URL redirects to `/admin/visits`, preserving the 30-day selection when requested.
- Admin uses the existing signed owner session and `projectAccess` authorization boundary. It is English-only, `no-store`, `noindex` and has no page transitions.
- There is only one authenticated identity, the owner. Visitor analytics must not introduce visitor accounts or a visitor identity system.
- Public page availability takes precedence over analytics. A database, aggregation or GeoIP failure must not turn a successful public page into an error.
- GeoIP sends the visitor IP address to an external provider. Provider credentials and endpoint details stay server-side and are never exposed to browser code.

## Goals

- Record successful public HTML page views without adding browser tracking JavaScript.
- Show traffic totals and trends alongside a useful detailed visit journal.
- Preserve long-term daily trends after sensitive raw visit data expires.
- Keep the data available only to the owner in the first version.
- Make future Pantheon read access possible without coupling the public site to Pantheon or exposing PostgreSQL.

## Non-goals

- No names, email addresses, accounts or verified identities for visitors.
- No visitor tracking cookie, fingerprinting, cross-site tracking or advertising integration.
- No historical backfill from logs that do not exist.
- No public analytics page or unauthenticated analytics API.
- No WebSocket connection or continuously open browser connection for “online now”.
- No Pantheon API, Pantheon authentication, SSH integration or agent actions in the first version.
- No Admin action audit log, server access log or SSH session journal.
- No paid GeoIP service without separate owner approval.

## Collection scope

Count a page view anonymously, and record a detailed visit if collection is enabled, only when all of these apply:

- the request method is `GET`;
- the route is a public HTML page, including the home page, Resume, Projects and public Project detail pages;
- the response is either `200 OK` with HTML or `304 Not Modified` after revalidation of an eligible public page;
- the request is not for Admin, an API route, a static asset, a health check or an unknown path;
- the visitor is not the authenticated owner;
- the visitor is not an obvious automated bot identified by a conservative User-Agent filter.

Analytics observes the completed routing decision. It does not infer a view before the response status and content type are known. A `304` can display a cached page even though it has no body. Each eligible response contributes at most one anonymous page view and one optional detailed visit; the old browser beacon does not record anything. HEAD requests, redirects, hidden-project 404s and other responses are not counted as page views. The existing separately qualified Resume PDF counter remains server-side.

Server-side collection measures eligible page loads, not guaranteed human attention. In particular, the site's speculative prerendering can produce a page load before navigation is activated. The first version accepts this approximation rather than adding a browser beacon.

Store timestamps in UTC. The implementation plan must choose one explicit timezone for daily boundaries and the Admin labels “today”, “7 days” and “30 days”, and use it consistently.

### Detailed visit data

Each raw visit contains:

- timestamp;
- IP address;
- visited path, without the query string;
- referrer, limited to origin and path where present;
- raw User-Agent;
- resolved site language, English or Russian;
- browser and device classification derived from the User-Agent;
- country and city returned by GeoIP when available.

Browser and device classification is approximate. Repeat visitors are also approximate and are determined from IP address and User-Agent. No additional visitor identifier or tracking cookie is introduced.

Visited query strings are not stored because they can contain private or irrelevant tracking data. Referrers are similarly reduced rather than storing complete URLs indiscriminately.

## GeoIP behavior

GeoIP is an enrichment step after the raw visit is safely recorded.

- Perform lookups only from the server, never from visitor browser code.
- Cache both successful and failed lookups by IP so each distinct IP does not cause a lookup for every page view.
- Do not query the provider for private, loopback, reserved or otherwise non-routable addresses.
- Apply a short timeout and the provider's rate limits.
- Never wait for GeoIP before returning the public page response.
- On timeout, rate limiting or provider failure, retain the visit with empty geographic fields.
- Do not log API credentials, full provider request URLs containing credentials, or visit payloads to application console output.

The implementation plan may select a provider that supports HTTPS and country/city responses and permits the intended caching and retention. Its free-tier limits and terms must be checked against current official documentation. A paid provider is a separate owner decision.

## Retention and daily totals

Use two conceptual data sets:

1. **Detailed visits**, containing the raw fields above and retained for 30 days.
2. **Daily totals**, containing anonymized counts and dimensions needed by the information board and retained for 12 months. They contain no raw IP address or User-Agent. `daily_metrics` is the sole source of anonymous page and Resume PDF totals, including pre-upgrade history. Detailed rollups are separate and do not add to the canonical page totals.

Daily totals preserve at least:

- views and approximate unique visitors per day;
- views by visited path;
- views by referrer;
- views by language;
- views by device class.

Rollup and cleanup are idempotent and safe after application downtime. Detailed records are deleted only after their daily totals have been durably produced. Cleanup removes expired daily totals as well as expired detailed visits. A restart must not cause a completed rollup to be counted twice.

## Admin information board

Introduce two Admin sections:

- **Projects** keeps the current project editor at `/admin`.
- **Visits** is a new owner-only page at `/admin/visits`.

Both sections share the existing Admin document policy and visible section navigation. Anonymous and read-only requests receive the same access treatment as the current Admin page. Within Visits, reading the anonymous Traffic report also requires the existing metrics read permission. No additional Admin role or user-management feature is introduced.

The Visits section contains:

- views and approximate unique visitors for today, 7 days and 30 days;
- a daily views and per-day unique visitors chart covering the last 30 days;
- popular pages over the last 30 days;
- referrer sources over the last 30 days;
- language and device summaries over the last 30 days;
- “online now”, defined as distinct approximate visitors with a recorded public page view in the last five minutes;
- a paginated detailed journal with filters for date range, IP address and visited path;
- a visit detail view showing the stored technical fields, including full User-Agent and referrer.

For the summary cards, approximate unique visitors means distinct `(IP address, User-Agent)` pairs over the entire selected window, not a sum of daily unique counts. A returning visitor therefore counts once in the 7-day or 30-day card. The daily chart instead shows distinct pairs within each individual day.

“Online now” therefore means recently active in the journal, not a live presence connection. It may refresh when the owner revisits or refreshes the information board.

The visual layout and interaction details belong to the designer and must use the existing Admin terminal aesthetic and design tokens. Pointer interactions follow the repository's `onMouseDown` convention while preserving keyboard and assistive-technology behavior.

## Read and authorization boundaries

All Admin HTML and JSON read endpoints that expose analytics require the same owner authorization as the existing Admin. Responses containing visit data use `no-store`; the information board remains `noindex`. Anonymous visitors must not be able to retrieve raw or aggregated analytics.

The future Pantheon integration should use a separate server-to-server HTTPS read endpoint with a dedicated read-only credential. SSH and direct PostgreSQL access are unnecessary for reading analytics and are not the intended integration mechanism. The first version does not build that endpoint or credential system, and it does not add speculative public API surface in anticipation of it.

## Failure behavior and data protection

- A failed analytics write does not change a successful public page response.
- A failed GeoIP lookup does not discard a visit or block a response.
- A failed rollup does not authorize deletion of the corresponding detailed visits.
- Journal results are paginated and database access is indexed for time, IP and path filtering rather than loading the full journal into the browser.
- Raw IP addresses and User-Agents never appear in public responses or third-party browser scripts.
- The only intentional third-party disclosure is the server-side GeoIP lookup described above.
- No analytics secret, GeoIP credential or connection string is committed to the repository.

## Deployment

Add committed Drizzle migrations and apply them through the existing deployment migration flow. Document any required GeoIP environment variables in the infrastructure example and deployment documentation without adding real credentials.

Apply the Visits migration after PR #47's unchanged migration. Do not reset the existing anonymous totals. Document that earlier page counts came from visible JavaScript-enabled documents and later counts measure eligible server responses. Keep detailed collection off until the public privacy notice is in place and the owner explicitly enables it; GeoIP has its own activation prerequisites. Existing project editing and underlying authorization policies remain unchanged.

## Verification

Use focused Bun tests and browser checks to establish that:

- eligible public HTML GET responses with `200` and `304` each create exactly one anonymous count regardless of the opt-in flag and exactly one detailed visit when it is on; stale beacons do not increment counts;
- upgrading a database with PR #47 applied preserves existing page-view and Resume PDF totals;
- Admin, API, assets, HEAD, redirects, 404s, hidden projects, bots and the authenticated owner are excluded;
- visited query strings and referrer query strings are not retained;
- public responses still succeed when analytics writes or GeoIP fail;
- GeoIP success, failure, timeout, cache reuse and non-routable IP handling behave as specified;
- anonymous and read-only callers cannot read Admin analytics or its JSON data;
- repeat-visitor and online-now calculations follow their documented approximations, including distinct visitors over an entire 7-day or 30-day window rather than summed daily counts;
- rollups are idempotent, raw deletion happens only after rollup, and both retention windows are enforced;
- Admin navigation preserves the existing project editor and the Visits filters, pagination and detail view work with keyboard access.

Run the full root Bun test suite, relevant browser checks, lint and dependency-boundary checks. Browser verification uses a local instance and does not access production, write through Admin or issue AI requests.

## Design calls made during capture

These are proposed defaults from the design discussion rather than explicit owner decisions:

- a separate `/admin/visits` route with Projects and Visits navigation;
- a five-minute window for “online now”;
- `304` revalidation responses count as page views;
- summary unique visitors are distinct over the whole selected window;
- the chart and breakdown panels use the last 30 days;
- query strings are excluded from visited and referrer URLs;
- speculative prerendering remains an accepted approximation instead of adding a browser beacon.

## Implementation choices left to the builder

These do not change the approved behavior:

- exact table and column definitions, indexes and migration names;
- the internal repository and controller decomposition following existing package entry-point and DI patterns;
- the durable rollup/cleanup scheduling mechanism appropriate to the single Bun deployment;
- whether browser/device parsing happens at ingestion or read time;
- the concrete GeoIP provider, subject to the constraints above;
- the owner-only Admin JSON shape and client rendering approach;
- the final visual composition produced through the designer workflow.
