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

**Terminal**:
The portfolio's assistant prompt: an intro line, a `>` prompt and a text input, plus the transcript of what has been asked. It appears inline on the home page and opens as a bottom panel from the header on Resume, Projects and individual Project pages. It is the only place a visitor talks to the assistant.
_Avoid_: console, chat window, shell, REPL

**Prompt line**:
The terminal's single input line: the `>` prompt followed by the text input. Typing goes there, and replies are appended above it.
_Avoid_: command bar, input field, textbox, composer

### Architecture

**Admin**:
The owner-only area. Projects at `/admin` edits the catalog; Visits at `/admin/visits` shows anonymous traffic counts, audience estimates and the visit journal. English only, never cached, never indexed.
_Avoid_: dashboard, CMS, back office, panel

**Visit / view**:
A view is one eligible public page load counted anonymously, including an HTTP `304` revalidation. The server also records a visit for the same load, a technical record in the journal. Neither proves that a person saw the page.
_Avoid_: hit (which can include assets or API requests)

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

**Estimated visitors / online now**:
An estimated visitor is a distinct pair of a known IP address and a User-Agent shared by detailed visits in the reporting window. The visit journal and audience estimates use the same definition. Online now counts estimated visitors seen in the last five minutes. Calendar dates are UTC.
_Avoid_: unique people, active sessions, live users

**Daily totals**:
UTC view and Resume PDF counts, plus separate detailed-visit estimates and breakdowns, kept for 12 calendar months without storing raw IP addresses or User-Agent strings in the totals. Counts from the detailed visits are not added to the anonymous view totals.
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
