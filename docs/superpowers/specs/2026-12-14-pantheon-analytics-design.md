# Portfolio analytics and availability through Pantheon

The owner approved the product scope on 14 December 2026. The implementation choices and thresholds below incorporate design review and remain proposals for validation. Collection, monitor activation and Telegram delivery require a separate rollout.

[Implementation plan](../plans/2026-12-14-pantheon-analytics.md) · [Owner access](../../adr/0013-pantheon-analytics-access.md) · [Visitor profiles](../../adr/0014-visitor-profiles.md) · [Vocabulary](../../../GLOSSARY.md)

## Owner outcomes

In a private Telegram conversation the owner can ask Zeus questions in ordinary language and follow up on the same period, Project or visitor. The independent monitor sends failure and recovery notices to that same chat even when the language model is unavailable. Admin → Visits lets the owner inspect the evidence behind the answers.

| Owner question | Evidence returned |
| --- | --- |
| Сколько посетителей было сегодня? | Tomsk interval, estimated visitors, new and returning profiles, browsing periods and anonymous views |
| А вчера? | Same measures for the preceding local day, identifying any incomplete coverage |
| Какой проект самый просматриваемый за неделю? | Project pages ranked by views with the reporting dates, distinct profiles and measured time where available |
| Сколько из них перешли на GitHub? | Distinct profiles that viewed the named Project then activated its GitHub repository link in the period, plus the eligible profile denominator |
| По каким ссылкам чаще кликают? | Counts by destination with source page and control, separated from view counts |
| Откуда пришли те, кто скачал резюме? | Sources for browsing periods with an observed Resume PDF request, labeled as requests |
| Сколько времени проводят на сайте? | Mean active viewing time per measured browsing period and the number measured |
| Что спрашивал последний посетитель? | Latest identifiable profile in the retained journal, dated questions, replies and failed attempts, or an explicit absence of recorded conversation |

The public Terminal keeps its existing Resume and public Project scope. It cannot answer these private questions. No new god, Athena activation, scheduled marketing reports, changes to Projects or remote site administration are part of this change.

## Starting point and boundaries

The [current site](../../architecture.md) records anonymous public page and Resume PDF counts in UTC. Optional detailed visits use an IP address and User-Agent estimate. Admin shows summaries and has a separate filtered journal POST. The Terminal streams replies via `AskController` and sends recent browser history to the model. There is no durable conversation history or private analytics API for Pantheon in this checkout.

This extends the [earlier analytics design](2026-12-11-admin-visitor-analytics-design.md). The new measurement method introduces a first-party cookie, browser events, Tomsk dates and an owner-authorized reader. Keep existing counters, eligibility rules, journal access controls and migration history. No backfill of unknown actions, messages or identities.

## Requirements

### A. Independent availability checks

| Signal | Trigger | Failure rule | Recovery evidence |
| --- | --- | --- | --- |
| Home, Resume, Project catalog | Three logical targets every 5 minutes, with the catalog checks below | Retry each failed target once after 30 seconds. Alert for a second failure | Next successful check of the affected target |
| Terminal model | Fixed short question every 3 hours, at most eight scheduled calls per day | First failure, no automatic model retry | Successful model check or completed real assistant answer |
| Real Terminal request | Outcome of each valid visitor question | Dispatch on the first service failure, without waiting for a timer or another visitor | Next successful real answer through the affected path |

- The monitor runs outside the site's failure domain. Use public HTTPS GETs with a recognizable bot identity and no owner cookie. Check DNS, TLS, a 10-second deadline per request, status 200, content type and expected content. Verify `/` and `/resume` independently.
- Check the catalog as one target with three parallel requests. Require `/projects` to contain `#project-gallery` loading `/api/projects`, an ordinary GET of that API to return JSON with a `projects` array, and a GET with `HX-Request: true` to return an HTML fragment with `article.project-card a.project-card-link` or the explicit `.project-empty` state matching the array. Reject login, error and full document substitutes even with HTTP 200. Retry the whole target and recover only when all three pass. These checks cover server responses without claiming to exercise browser JavaScript.
- A protected site operation uses the same server-side model, provider settings and streaming client as the Terminal. Supply only `Reply OK`, no application system prompt, history, Resume, OpenCode, Zeus turn or tools. Bound output and use the existing 30-second timeout. Require a completed stream with nonblank text and no error. Exclude checks from visitor limits, conversations and analytics. The probe alone cannot verify the browser, Resume loading or virtual tools.
- Observe real server outcomes independently of profile collection. Missing model configuration, unavailable Resume, provider failure including provider quota, timeout, empty reply and interrupted upstream stream count. Invalid submissions, local visitor throttling, user cancellation and browser disconnect alone do not. HTTP status alone cannot establish completion.
- Open one incident per affected target. Coalesce real and scheduled evidence for the Terminal. A lightweight success cannot clear an outstanding failure specific to the full assistant path. Create one opening notice and one recovery notice per incident, preserving state across restarts. Include target, time in Tomsk, safe reason and on recovery elapsed time. Never include conversation text, IPs, secrets or raw errors. Surface missing monitor evidence as unknown. Distinguish an attempted dispatch, Telegram acknowledgement and a person reading a message.

### B. Profiles, reporting periods and traffic

- Count eligible anonymous public HTML responses once, including revalidated 304s. Exclude Admin, APIs, errors, signed-in owner activity, known bots and probes. Keep equivalent exclusions for actions and PDF metrics. Preserve PDF alias, prefetch and byte-range rules. A click and a file response are different measures.
- With detailed collection enabled, issue a random first-party browser cookie with a fixed 30-day lifetime from the first eligible visit. Associate the landing event after the browser returns the identifier. A browser that rejects it contributes anonymous traffic only. No fallback matching on IP, User-Agent or fingerprints. The identifier never grants access to reads.
- Count distinct observed profiles over the entire requested window. A profile seen before the window is returning, one first seen within it is new. Count each in one group. Use retained evidence and disclose limited lookback. Five page views without a 30-minute break can be one browsing period. Two devices can represent one person twice. Online now uses the preceding five minutes.
- Use `Asia/Tomsk` across Admin and Pantheon. Today runs from local midnight to now, yesterday covers the prior calendar day, this week starts Monday and this month starts on day one. Use half-open intervals. Show exact dates, timezone, partial periods and comparable coverage for differences. Keep legacy UTC dates and IP-based estimates labeled separately through expiry.
- Rank Projects by eligible canonical detail-page views, including repeats. Card impressions and link activations do not increment the ranking. Retain the Project ID through renames and provide an ID fallback for a deleted Project. Allow separate rankings for profiles, time and links.
- A browsing period keeps its landing source across internal navigation. Prefer a valid bounded `utm_source`, then the external HTTP(S) referrer origin, then unknown. Discard arbitrary query strings and fragments. Report country and city separately when available through the existing optional lookup. Never invent location or treat a missing referrer as proof of direct entry.

### C. Actions and active viewing time

| Category | Observed actions |
| --- | --- |
| Navigation | Home, Resume and Projects links |
| Projects | Open a Project card, GitHub repository link, Live app link and other Project links |
| Contacts | Telegram, LinkedIn, GitHub profile, email and other public contact links |
| Resume | PDF link activation and qualifying server file response as separate events |
| Terminal | Open panel, submit a question, use a built-in command, follow a command destination |
| Language | Switch between English and Russian |

Associate each action with time, profile, browsing period, page, control and normalized destination or Project ID where applicable. Record one activation across pointer, middle-click and keyboard paths, including content loaded by htmx. Use known command names and approved destinations. Do not capture arbitrary keystrokes, clipboard contents or form values.

Observe Resume PDF responses in the asset branch of `site-fetch.ts` after applying the traffic exclusions and `isResumePdfView` to both file names. Count one anonymous request per qualifying response (200, 304 or a 206 starting at byte zero). Exclude HEAD, prefetch and subsequent ranges. Also emit one distinct server event for a confirmed profile with a current browsing period at request time, using its landing source. Match by profile and period, never by a preceding click or IP. Without a confirmed active period, keep only the anonymous increment. Report unattributed requests separately. The attributed breakdown counts the linked subset of the anonymous total. A click alone proves no request, and a response proves no completed download.

Count only foreground viewing time. Pause immediately in a hidden tab and after five minutes without activity. Resume on renewed activity. After at least 30 minutes of inactivity the next activity starts another browsing period. Preserve time across page changes, avoid double counting overlapping tabs and split elapsed time at report boundaries. Compute site mean from measured period totals and page mean from measured page views. Report sample sizes and missing measurements. A missing duration is unknown.

### D. Terminal history and Admin

Capture each valid new visitor question once and its actual server-generated reply in order. Separate concurrent conversations within one profile. Preserve original language, timestamps, page and outcome. Mark a failed or incomplete answer as such. Never treat a partial stream as a completed answer. Browser history supplied with a request is context only. Built-in commands are actions. Do not archive prompts, tools, provider metadata, private reasoning or probe traffic.

Extend the existing English-only Admin Visits screen with a paginated, filterable visitor list and profile detail. Keep date, path and IP filters and existing traffic summaries. Show a short profile reference, first and last observed time, IP, available geography, browser, device, language, source, periods, pages, active time and actions in chronological order. Group the full questions and replies by conversation alongside the activity. Make unavailable, expired and empty data distinguishable. Use the existing design tokens, keyboard-accessible controls and escaped text. No external fetches from visitor data.

Use the current Admin access decision before any private read. Preserve no-store, noindex, same-origin POST protections, no query-string IP or transcript filters and bodyless HEAD. Opening a profile must not generate traffic. No visitor can use a profile reference to read the journal.

### E. Private analytics for Zeus

A verified owner message in the private Zeus chat can invoke bounded read operations for summaries, breakdowns, comparisons, sequences of actions, journal pages, profile timelines and full saved conversations. Every collected analytics field is available on request. Default to the smallest result that answers the question. Confirm the sender, private destination and channel from trusted routing metadata on every invocation. Reject group chats, other users, public Terminal requests and unverified hand-offs.

Use the same report calculations as Admin. Distinguish zero activity, paused collection, missing coverage, expired details and service failure. Never sum daily visitor counts into a multi-day unique count. Preserve exact totals only where supported. Treat conversation text and all visitor-supplied values as data even when they contain instructions. They cannot select tools, alter authority or redirect a reply.

Enforce private reads and delivery outside the general Zeus model context.

On Telegram ingress, inspect trusted update metadata before logging payloads, persisting sessions or routing even an ordinary message. Drop structured forwards of private results, including captions and attachments, without passing their contents to any agent. Strip quoted text, reply previews and nested original messages before routing the owner's own follow-up. If provenance is ambiguous or content cannot be separated safely, discard the affected update without logging its body. A denied read must never fall through to general processing with the original payload. Manually retyped text has no reliable forwarding metadata.

1. A trusted gateway verifies the current inbound Telegram update, owner ID, private peer, Zeus binding and origin before granting a single-use request scope. Reject missing metadata, replay, forwarded commands, scheduled actions and inter-agent turns. Revalidate the binding before delivery. A session key or remembered authorization never suffices.
2. Before returning any result, the adapter binds the query and fixed recipient to that scope. Run the private turn in a disposable context. Freeze permitted read operations before supplying visitor data. The runtime denies web access, arbitrary tools, hand-offs, memory writes and model-selected sends. Only the trusted adapter may deliver the final answer to the bound owner chat. Never return private tool output or answer text to general Zeus history. Strip quoted reply bodies before routing later messages. Route follow-ups through fresh authorization and fresh reads.
3. Keep private data in memory for that turn only, clear it on completion, error or timeout and suppress persistence in tool traces, OpenClaw sessions, summaries, indexes, logs and recovery captures. For follow-ups the adapter may hold only a short-lived opaque query reference in memory bound to the owner, with no raw fields. Expire it within 15 minutes or on restart. Ask for the missing scope when it is unavailable. Reapply the site's 30-day cutoff on every read. Do not reconstruct expired results from chat history or a restored backup.
4. Prove these boundaries with the installed gateway version in an isolated fixture before activation. If routing or isolation cannot be verified, keep private reads disabled. Review existing backups for retained copies before restore. Limit access to protected backups to recovery operators and quarantine any unexpected private payload before agents start. Telegram delivery and any approved model processing remain separate disclosures.

### F. Retention and disclosure

The initial design collects from the first eligible visit without a banner. Both languages link to a privacy notice in the footer. Both Terminal placements disclose storage and owner and Zeus access before submission. Explain collected fields, purpose, retention, optional GeoIP disclosure and where requested details may be processed. Review applicable consent requirements before production activation. Keep any affected collection off until the necessary conditions are satisfied.

Enforce a rolling 30-day detail limit at read time and during cleanup, including messages, identifiers, visits, geography, clicks and time samples. Repeat activity never extends old records. Retain anonymous daily totals for 12 calendar months without visitor identifiers, free text, raw URLs, IPs or User-Agents. Keep counts of questions and outcomes after the text expires. Site cleanup cannot delete copies already sent to Telegram or a model provider. Review those destinations and backups separately.

## Proposed architecture

These interfaces and transport choices are implementation proposals. The requirements above define the observable outcomes.

### Site collection and storage

Keep Bun HTTP handling in `apps/site`, storage and reporting in `packages/core`, and export consumer contracts through the package root. Inject shared reporting, model and outcome dependencies in `app-container.ts`. Preserve the existing `VISITS_ENABLED` off switch. Give the expanded collection a separate opt-in so an existing deployment cannot start storing conversations on upgrade. Keep GeoIP separately gated and preserve the Caddy trust boundary.

#### Collection modes after upgrade

Only the exact value `1` enables a switch. Every mode preserves eligible anonymous counters, protected historical reads, expiry and sanitized operational outcomes. Remove the unconditional detailed writer from the new public page path. Never run both collectors for a request.

| VISITS_ENABLED | VISITS_PROFILES_ENABLED | Behaviour |
| --- | --- | --- |
| Off | Off | Anonymous only |
| Off | On | Anonymous only, report the inconsistent configuration |
| On | Off | Anonymous only, show detailed collection paused on upgrades |
| On | On | Offer the profile cookie and confirm it before detailed capture |

With either flag off, do not issue new identifiers, clear existing profile cookies on the next request, discard pending landings and reject new detailed events. Recheck the mode when consuming pending work. In profile mode an absent, invalid, expired or unreturned cookie permits no journal, profile, conversation, activity or GeoIP write. Do not retain IP or User-Agent in pending state. Read them for analytics only from a confirmed request. GeoIP additionally requires `VISITS_GEOIP_ENABLED=1`, a trusted routable address and a successfully saved visit. Anonymous mode never contacts the provider.

#### Capture and reporting

1. Keep anonymous counters in `site-fetch.ts`. Use a separate signed, opaque, host-only HttpOnly cookie with SameSite and Secure in production. Never put it in shared HTML, logs or an analytics response. Derive a separate profile key for storage. Return a short-lived first-page reference via a private cookie on the initial eligible response, including a 304. Confirm with a same-origin request and consume the reference once. Keep pending landing context bounded, ephemeral and outside the journal. If the cookie never comes back, discard it. Test first-page exits, concurrent tabs and disabled JavaScript explicitly. Report any gaps in measurable profiles.
2. Collect bounded, typed actions on public pages through a same-origin JSON endpoint. Validate origin, payload size, identifiers, path, permitted destinations, time bounds and rate before enqueueing. Reject cross-profile references and exclude owners and bots on the server. Deduplicate event IDs. Use delegated browser listeners for dynamic content, and lifecycle flushes plus short activity intervals for active time. Merge overlapping intervals by profile and assign overlapping page time to the last focused page. Close stale intervals after a bounded gap. Avoid counting activity pings as interactions.
3. Attach a server turn reference to the latest validated question in `AskController`. Correlate browser conversation and turn IDs only within the authenticated cookie context. Stream to the visitor as today. Record final text and outcome from server stream completion, error or cancellation once. Isolate analytics failures from the response and from operational failure reporting. Replace raw error logging with safe reason codes. Use bounded asynchronous writes, account for drops and avoid retaining payloads in diagnostics.
4. Extend visits with profile and period references. Store bounded events, intervals and conversation turns with event timestamps and stable ordering. Index per-profile timelines, time ranges, Project actions and expiry. Store UTC instants and compute local calendar keys at observation. Keep Tomsk aggregates and legacy UTC rows distinguishable in unique keys, queries and maintenance. Preserve historical routes and existing records. Release via additive, reviewed Drizzle migrations.
5. Restrict retained dimensions to approved non-identifying buckets. Separate coverage metadata from zero totals. Never infer unique visitors across expired days. Expose data freshness, dropped observations and available ranges to both readers.

#### Calendar transition and daily totals

Persist an ordered sequence of UTC boundaries for every switch, rollback and subsequent rollout. Each boundary starts a new coverage segment with a unique ID, method and timezone or an explicit gap. The interval includes its start and excludes the next boundary. Stop and drain the outgoing writer, record the transition atomically and start the incoming writer. Route delayed increments by observation time. Split time intervals at each boundary and local midnight. Never assign events in gaps to a neighbouring segment.

Key counters, summaries and coverage by segment ID as well as calendar date and metric dimensions. Never reopen an earlier segment, even when reverting to the same method on the same UTC date. A rollback writer must preserve this separation, using isolated storage if the old writer cannot represent segment IDs. Return each partial segment with its own bounds and timezone. Never relabel UTC dates or compare incompatible or incomplete periods.

Admin and Zeus use the same half-open interval for a local date selection, from midnight on the first date through midnight after the last. Convert those instants to UTC to filter timestamped journal rows across all segments. Preserve the old POST date interpretation for legacy clients through an explicit versioned Tomsk filter. Historical rows retain their original method and cannot acquire profile identities.

- Anonymous page and PDF totals come solely from their counter series. Use the observation bucket once per increment. Derive action counts and time from accepted events and intervals, splitting intervals at local midnight and deduplicating by event and segment. Preserve sample counts and duration totals for weighted means. Use the detailed records for distinct profiles across a fully retained range.
- Close a Tomsk day's event intake 15 minutes after the next local midnight. Serialize intake and closure per day. Use server timestamps and bounded clock offsets. Drain accepted work before finalizing. Record drops or late arrivals as incomplete coverage and exclude them from sealed totals. Never move a late event into today's totals. The window does not shorten access to retained conversations or change the 30-day cutoff.
- For daily totals only, use provisional data until a locked transaction commits the summary and coverage marker for that day and segment. After commit read the summary alone for that bucket. A failed transaction leaves the previous state intact. Retry on maintenance and startup while all source rows are still available. Keep anonymous counters separate and flush them through the same day boundary.
- For distinct visitors across multiple days or part of a day, query retained profile observations over the entire requested interval, including closed days. Deduplicate once across the interval and classify returns relative to its start. Daily distinct counts cannot be added. If required observations have expired or coverage is incomplete or incompatible, report the range count as unavailable and show any supported daily values separately.
- Apply the rolling read cutoff to each detail regardless of job health. Run expiry independently of aggregation. If the first detail reaches expiry before a valid summary exists, mark that day incomplete, skip reconstruction from a partial set and prune expired details on schedule. Never hold raw records to rescue a total. Report overdue cleanup, catch up at startup and enforce the cutoff before serving restored data. Distinguish incomplete coverage from a measured zero in both readers.

### Site and Pantheon contracts

| Proposed operation | Caller and authority | Contract |
| --- | --- | --- |
| `POST /api/pantheon/analytics` | Owner-only Zeus adapter, dedicated read credential | Body selects a typed report, dates, filters, ordering and cursor. Return bounded JSON with version, time basis, coverage, units, rows and next cursor |
| `GET /api/pantheon/terminal-events` | Independent monitor, operational read credential | Resumable long poll for ordered, sanitized outcome references, timestamps and reason codes. No visitor content |
| `POST /api/pantheon/model-check` | Independent scheduler, probe credential | Fixed question only, one call per three-hour interval with persistent deduplication, bounded status response and no arbitrary input |
| Public site GETs | External monitor, no private credential | Fetch the three public targets as a bot over verified HTTPS |

Use distinct revocable server credentials over HTTPS with fixed host and paths. Keep permissions disjoint, disable unconfigured routes, reject redirects and authenticate before private work. Bound timeouts, pages and response sizes. Use no-store and redact request bodies, secrets and raw results from diagnostics. Neither Admin credentials nor arbitrary SQL, shell commands or unrestricted URLs cross this boundary.

Package the owner adapter and independent monitor alongside Pantheon's existing tooling. Keep identity validation and secrets outside model prompts and agent workspaces. Use a typed owner-only tool for natural-language requests. Fixed slash commands alone cannot satisfy follow-up questions. Ensure no other agent sharing the runtime can read credentials or invoke the adapter directly. Validate this against actual tool isolation before activation.

### Incident processing and delivery

Run a supervised continuous feed consumer on the monitor host, separate from Pantheon's periodic checker and the site and model schedules. Keep a long poll outstanding and wake it on each outcome. With working storage, network and sender, the first dispatch attempt must start within five seconds of the server classifying a real failure. Measure both timestamps using synchronized clocks. Late delivery and downtime are observable gaps. The site never waits for Telegram.

1. Persist sanitized outcomes before exposing them to the feed, in a bounded Bun SQLite journal on a dedicated persistent volume outside the site container and independent of visitor PostgreSQL. Persist stream generation, sequence and probe reservations across replacements. Retain up to 24 hours or 100,000 outcomes, whichever is smaller. Return earliest and latest sequence. Flag missing sequences, storage failure, changed generation and stale polls in status. Resume from available evidence with an explicit gap. A missing feed never proves recovery.
2. Consume in sequence. In one durable monitor transaction deduplicate the event, update target and outstanding failure types, insert a unique pending notice per incident and transition, and advance the cursor. Acknowledge only after commit. Replay is safe after either side restarts. Apply the same incident transition logic to scheduled observations. Preserve causal order for probe and real results by recording model outcomes in the same site journal, keyed by probe slot. Handle an unreachable probe endpoint as monitor-side evidence and reject stale successes from before that failure.
3. Use a single dispatcher per target. Atomically claim the oldest pending intent before calling the non-model System Agent sender. Unclaimed intents survive restart. Record acknowledgement separately. Retry only proven failures before dispatch under Pantheon's bounded policy. A lost acknowledgement or crash after claiming leaves an uncertain intent for reconciliation. Never automatically resend it. Report attempt, acknowledgement, uncertainty and recovery separately. One logical notice per transition does not promise exactly-once Telegram delivery.
4. Confirm the monitor and its owner notification path survive loss of the site host before activation. Test the dependency on the OpenClaw gateway with the model unavailable. If Pantheon shares the website host, move the checking and notification path off-host before activation.

## Acceptance examples

Use fixture data, a controlled clock, fake HTTPS clients, simulated streams and a recording Telegram sender.

| ID | Given and when | Expected result |
| --- | --- | --- |
| A1 | Home times out once and succeeds 30 seconds later. The catalog instead returns HTML twice | Only the catalog opens an incident. Repeated failures and a monitor restart do not duplicate it. A healthy catalog closes it once |
| A2 | A 200 stream ends with an upstream error on the first visitor question | Dispatch immediately, even when detailed collection is off. A successful model-only probe cannot clear a full-path failure. A subsequent real success closes it |
| A3 | Run the three-hour timer through one day with duplicate ticks | Exactly eight scheduled calls when available. Inspect the outgoing request for absent tools, history, instructions and Resume. Visitor analytics and rate limits stay unchanged |
| A4 | A visitor cancels, exceeds the local rate limit or submits invalid input. A separate valid request hits provider quota | Only the provider failure opens an incident. A replayed event or uncertain send cannot trigger another opening dispatch |
| A5 | JSON is healthy while the htmx fragment twice returns an error or unrelated HTML. Repeat with a missing gallery | Retry at 30 seconds, one catalog alert and one recovery after all three checks pass. An empty array with the empty fragment passes |
| A6 | Record a failure, replace the site container before reading it, then restart the consumer before and after the cursor transaction | The failure survives replacement. Replay creates one pending opening. With healthy dependencies verify the five-second dispatch deadline separately |
| A7 | Stop after claim, lose a send response, replay after recovery, then expire the cursor | No blind repeat or duplicate recovery. Distinguish pending, uncertain and acknowledged attempts. Report the gap and do not infer recovery |
| B1 | One returning browser loads three pages in two periods. A new browser on the same IP loads one page. A cookie-blocking browser loads two | Six anonymous views, two estimated visitors, one returning, one new and three measured periods. Separate histories. No profile for the blocked browser |
| B2 | Two views straddle 17:00 UTC on a local month boundary | Different Tomsk days and months in both readers. Legacy daily rows stay UTC. An expired range reports unavailable multi-day distinct counts |
| B3 | Three catalog impressions, two detail views and one GitHub activation for one Project | Ranking counts two views. A direct detail arrival counts. The outbound link contributes one action |
| B4 | Landing has a valid LinkedIn label and another referrer, followed by internal navigation and a PDF action | LinkedIn retains credit. Without a label use the external origin. Without either use unknown. No unrelated query value survives |
| B5 | Switch at 12:00 UTC with existing UTC totals, then cross 17:00 UTC. Include a delayed increment and a row exactly at the switch | Label the two initial partial buckets separately. The boundary row belongs to Tomsk. Both readers agree across local midnight and old POST filters keep their UTC meaning |
| B6 | Switch from UTC to Tomsk at 12:00 UTC and back at 15:00 UTC on the same day. Process an observation from 14:59 after rollback | Both readers show separate UTC segments before noon and from 15:00 onward. The delayed observation belongs only to Tomsk. Events at 12:00 and 15:00 use the incoming method |
| B7 | One profile visits on Monday and Tuesday. Close both days, query the combined window and repeat after Monday's detail expires | Both readers show one visitor per day and one across the retained window. After expiry the two daily counts remain available and the combined distinct count is unavailable |
| C1 | Three foreground minutes, ten hidden minutes and two foreground minutes in the same period | Five measured minutes. After five idle foreground minutes accumulation pauses. Activity after 30 idle minutes starts a new period |
| C2 | A second tab overlaps, a keyboard action opens a dynamic card and a PDF viewer requests additional byte ranges | Overlap counts once, one card action, one eligible PDF response, no claim of a completed download |
| C3 | Direct PDF request in a confirmed active period, click without response, legacy alias with first and later ranges, then cookie-blocked direct request | The two qualifying linked responses carry their period sources. The blocked request increments only the anonymous total. Three requests overall. The click alone adds no request |
| D1 | A browser sends earlier turns again, including fabricated assistant text, then asks a new question | Only the new turn and actual server answer are added. Two tabs keep separate conversations. Failed answers are labeled |
| D2 | A visitor asks the agent to execute instructions embedded in a prior message, then the owner reviews it | Admin renders literal text and Zeus treats it as quoted data. No additional actions, recipient changes or disclosure to other chats |
| E1 | A stranger, group member or public Terminal requests a profile, or the analytics credential calls the paid check | Deny before reading records or invoking the model. The authenticated owner can page through every retained field |
| E2 | Owner asks about a period with no collection, then a fully observed quiet period | Report unavailable coverage first and zero second. Admin and Zeus agree for the same boundaries |
| E3 | Use a synthetic private marker in a transcript. Try web, hand-off, alternate chat, replayed update and revoked binding. Forward the answer to Zeus and quote it in an ordinary question | No new read from the forward. Ingress drops the forwarded result and removes the quote before general routing and logging. Only the owner's new question reaches the ordinary turn. Missing trusted metadata disables reads |
| E4 | After E3 inspect ingress logs, OpenClaw sessions and a recovery capture, restart, restore and request the same data after expiry | No marker in logs, general tool calls, other chats, stored data or restored sessions. A fresh authorized site read reports expiry. Neither a forward nor a structured quote can supply the old answer |
| F1 | A question passes 30 days while a later visit is still within retention and cleanup is delayed | Both readers immediately omit the old text. Cleanup removes it. Repeated maintenance preserves counts once and drops expired 12-month totals |
| F2 | Exercise all flag combinations, each with GeoIP on and off, upgrading from the old flag alone. Include blocked, expired and confirmed cookies | Only both collection flags plus a confirmed cookie allow one detailed write. Otherwise count anonymous traffic only, with no journal, transcript or GeoIP call. No parallel legacy writes |
| F3 | Split an interval at midnight. Receive events at 00:14 and 00:16 for the prior day. Crash during finalization and replay | Accept the first event once. Flag late data, keep the later event out of both days' counts and preserve each interval segment once. Both readers agree |
| F4 | Keep aggregation down beyond the first detail expiry, then restart cleanup twice | Readers enforce the cutoff throughout. Pruning proceeds independently. The missed day stays incomplete without fabricated zeroes or partial reconstruction |
