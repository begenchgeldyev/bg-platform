# Glossary

The vocabulary of `begenchgeldyev`: a personal portfolio site whose project catalog the owner edits from a browser. These are the canonical words. Code, UI copy and future documents should use them, and the `_Avoid_` lists name the words that previously meant the same thing.

## Language

### Product

**Resume**:
The owner's professional summary for prospective employers, presented as a web page and a downloadable PDF. Both are formats of the same summary. Russian: «Резюме».
_Avoid_: CV, curriculum vitae

**Project**:
One entry in the portfolio catalog: a name, and optionally a description, a body, an image, tags, a GitHub repository link and a Live app link. Only the name is required.
_Avoid_: entry, portfolio entry, work, works, item

**GitHub repository link**:
The destination for a project's source repository on GitHub. Separate from the project's page on this portfolio.

**Live app link**:
The destination for a project's running application. Optional even when a GitHub repository link exists, and separate from its portfolio page.
_Avoid_: live project page (when referring to the portfolio page)

**Hidden**:
A project the owner has switched off. A hidden project is absent from the public list and JSON, and its page answers 404. The admin form shows the inverse of this flag as a visibility toggle, so "published" means "not hidden".
_Avoid_: unpublished, draft, private, visibility (as a stored property)

**Image**:
The picture on a project's card and page, stored with the project as a data URL.
_Avoid_: photo, thumbnail, cover, screenshot

**Site icon**:
The portrait identifying the site in browser tabs and bookmarks.
_Avoid_: logo

**Tags**:
Free-text labels on a project, stored on the project itself and shown on its card.
_Avoid_: stack, stack lines, skills, keywords, topics

**Contribution**:
A public pull request the owner authored in a repository they do not own, shown on the Projects page as open, merged, or closed.
_Avoid_: OSS repo, open-source project, PR activity

**Language**:
The visitor's reading language: English, the default, or Russian. It belongs to the visitor, not to a page, and it never appears in the URL.
_Avoid_: locale, lang code, translation

**Owner**:
The one person allowed to edit projects, and the only identity the site authenticates.
_Avoid_: user, admin

**Pantheon**:
The owner's private group of assistants. In the owner's Telegram chat, Zeus can read site analytics down to individual visits, and the monitoring service reports outages and recoveries independently of Zeus.
_Avoid_: Terminal, public assistant

**Site availability**:
The ability to reach the home page, load the Project catalog and read the Resume page from outside the site. Catalog availability includes its public page, the list displayed there and the public data used by other clients.

**Terminal**:
The portfolio's assistant prompt: an intro line, a `>` prompt and a text input, plus the transcript of what has been asked. It appears inline on the home page and opens as a bottom panel from the header on Resume, Projects and individual Project pages. It is the only place a visitor talks to the assistant.
_Avoid_: console, chat window, shell, REPL

**Terminal model check**:
A short, scheduled question that tests whether the Terminal's model can complete a reply. It tests model availability only and is excluded from visitor activity.
_Avoid_: visitor question, end-to-end Terminal check

**Terminal incident**:
A period that begins with the first failed model check or the first time the assistant fails to answer a valid visitor question. Further failures belong to the same incident until recovery is confirmed.

**Terminal conversation**:
The full sequence of questions a visitor sent to the assistant and the assistant's replies, in order. The owner can review the conversation alongside the visitor's activity in Admin.
_Avoid_: question summary, command history

**Prompt line**:
The terminal's single input line: the `>` prompt followed by the text input. Typing goes there, and replies are appended above it.
_Avoid_: command bar, input field, textbox, composer

### Architecture

**Admin**:
The owner-only area for editing Projects and reviewing traffic, visitor profiles and Terminal conversations. English only, never cached, never indexed.
_Avoid_: dashboard, CMS, back office, panel

**Visit / view**:
A view is one eligible public page load counted anonymously, including an HTTP `304` revalidation. With detailed collection enabled a confirmed profile can also have a visit recorded for the same load. Neither proves that a person saw the page.
_Avoid_: hit (which can include assets or API requests)

**Project view**:
A view of an individual Project page. The default Project ranking counts these views, including repeat views, and excludes appearances of the Project card in the catalog.
_Avoid_: card impression, Project link click

**Visit journal**:
The owner's filterable record of detailed visits over the last 30 days, with a page view count and a history of visited paths and times for each estimated visitor. Each visit with an unknown IP address stands alone.
_Avoid_: access log, visitor directory

**Device details**:
The device type (phone, tablet or computer), model, operating system and browser reported for a visit, including versions when available. A device family such as iPhone can be known even when the exact model is unknown.

**Visit location**:
The approximate country and city associated with a visit's IP address. Either can be unknown.
_Avoid_: exact location, home address

**Referrer**:
The referring site and, when available, the page path reported by the browser for a visit. A missing referrer means the source is unknown.
_Avoid_: direct visit (when the referrer is missing)

**Visitor profile**:
The activity and Terminal conversations linked to one browser. A profile can span repeat visits for up to 30 days and may represent several people sharing a browser.
_Avoid_: verified identity, visitor account

**Browsing period**:
One stretch of site activity in a visitor profile, spanning any number of page views. The next activity after 30 minutes or more of inactivity starts a new period.
_Avoid_: session, page view

**Traffic source**:
The source of a browsing period, taken from the landing link's UTM source label or the external site that referred the visitor. If neither is available, the source is unknown.
_Avoid_: previous page, direct traffic (when the source is unknown)

**Active viewing time**:
Time spent viewing a page in the foreground, paused after five minutes without interaction and resumed on return to activity. Average time on site is the mean active viewing time per measured browsing period.
_Avoid_: elapsed time, time since page load

**Visitor action**:
A recorded interaction with site navigation, a Project, a contact link, the Resume PDF, the Terminal or the language switch. Activating a link does not establish that the destination opened or a file finished downloading.

**Estimated visitors / online now**:
The estimated visitor count is the number of distinct visitor profiles seen in the reporting window, regardless of repeat views or browsing periods. Online now counts profiles seen in the last five minutes. The legacy UTC reports estimate visitors separately by normalized IP and User-Agent.
_Avoid_: unique people, active sessions, live users

**Returning visitor**:
A visitor profile seen in the reporting window that also has a recorded visit before the window began. A profile first seen during the window counts as new for that report.

**Reporting day**:
A calendar day from midnight to the next midnight in Tomsk time (Asia/Tomsk) for Admin and Pantheon. Historical totals retain their UTC label, with partial days shown separately at the transition.

**Daily totals**:
View and Resume PDF counts for one reporting day, plus separate detailed-visit estimates and breakdowns, kept for 12 calendar months without storing raw IP addresses or User-Agent strings in the totals. Counts from the detailed visits are not added to the anonymous view totals.
_Avoid_: raw visits, visit journal

**Session**:
The owner's signed `bg_session` cookie. Its claims are the owner's identity and an expiry, and there is no server-side session store.
_Avoid_: login token, JWT, auth cookie, token store

**Secret**:
`ADMIN_SECRET`, the owner's password and the session signing key at once. Rotating it invalidates every existing session.
_Avoid_: password (when the signing role is meant), API key

**Policy**:
A stored rule that allows or denies an action on a resource for a subject that matches a condition. Its effect is allow or deny; deny wins, and no match means deny.
_Avoid_: rule, permission, ACL entry, grant

**Subject**:
The identity a policy is evaluated against: the session's owner, with its role and attributes. A request without a session evaluates as a viewer.
_Avoid_: user, principal, actor

**PEP / PDP / PIP**:
The three parts of authorization. The PEP asks (`canAccess`, `enforce`), resolving the subject and loading policies; the PDP decides (`evaluate`) as a pure function; the PIP loads subjects and policies from the database.
_Avoid_: auth middleware, guard, gatekeeper, interceptor

**Virtual tools**:
The `whoami`, `ls`, `cat` and `projects` commands the assistant may run. They read the site, not a shell and not a filesystem.
_Avoid_: shell, sandbox, tool calls, commands

**Grounding**:
The Resume page's text, plus the read-only virtual site lookups the assistant may make. Nothing comes from an index and nothing is fetched from the web.
_Avoid_: knowledge base, RAG, index, training data, embeddings
