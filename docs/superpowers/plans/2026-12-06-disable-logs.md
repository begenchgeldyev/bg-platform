# Temporarily Disable Logs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hide Logs from every visitor entry point and make direct `/logs` requests return 404 while retaining its source implementation.

**Architecture:** Disconnect Logs at its existing SSR page registration, shared header and Terminal command table; use the server's existing unknown-path fallback rather than adding a route. Retain inactive templates and translations, and adjust existing tests and documentation to the reduced public route set.

**Tech Stack:** Bun, TypeScript, server-rendered HTML, inline Terminal JavaScript, Playwright, Biome.

**Spec:** `docs/superpowers/specs/2026-12-06-disable-logs-design.md`

## Global Constraints

- Keep `apps/site/pages/logs.html`, `apps/site/pages/logs.ru.html` and existing Logs translations in source.
- `/logs` must return 404 in English and Russian; no redirect, feature flag, replacement page or API implementation.
- Remove the header link, Terminal command/help entry and prerender hint; do not change unrelated public behavior.
- Do not access production, write through Admin or issue AI requests.
- Run repository validation from the root with Bun; use the canonical preview on port 8613 for browser checks.

## Review Focus

- A direct or bookmarked `/logs` request must use the same 404 behavior as any other unknown path, in either language.
- Typing or tab-completing `logs` must fall through to the existing unknown-command path and must not navigate.
- Speculation rules must not prefetch a now-disabled route, including when other page transitions remain enabled.
- Previously cached production page entries must not be consulted for a path removed from `PAGE_CONFIGS`.
- Disabled Logs page code must not cause unrelated htmx or `/api/logs` requests on enabled pages.

---

### Task 1: Disable SSR and header entry points

**Files:**
- Modify: `apps/site/site.ts:7,135-165,257-264`
- Modify: `apps/site/components/page-transitions.html:1-11`
- Test: `apps/site/site.test.ts`
- Test: `apps/site/performance-assets.test.ts`

**Interfaces:**
- Consumes: existing `renderPage(pathname: string, lang: Lang, req?: Request): Promise<Response | null>` and the server fallback for `null`.
- Produces: `NavKey = 'projects' | 'resume'`; enabled page configs only for `/`, `/resume` and `/projects`; no `/logs` navigation or prerender registration.

- [ ] **Step 1: Write failing SSR tests**

Replace the Logs-heading block with a `disabled Logs` block whose tests assert, for both `en` and `ru`, that `await renderPage('/logs', lang)` is `null`. For each language and each enabled static path (`/`, `/resume`, `/projects`), assert a 200 response, no `header a[href="/logs"]`, and no `"/logs"` entry in the parsed speculation-rules JSON. Add one production-mode case: warm `/logs`, then remove its config in the implementation and verify the path is now `null`; the implementation's config lookup must precede cache reads. Remove Logs from existing title, footer, Terminal-placement and navigation expectations, and make English/Russian navigation assertions explicitly reject Logs labels.

- [ ] **Step 2: Run focused tests to verify the new assertions fail**

Run: `bun test apps/site/site.test.ts`
Expected: FAIL because `/logs` still renders, its header links remain and its prerender entry remains.

- [ ] **Step 3: Disconnect the page and header**

Delete only the `/logs` `PAGE_CONFIGS` entry, the `logs` member of `NavKey`, and the `renderNavLink(... '/logs' ...)` array item. Do not delete the Logs fragments or translations. Remove `/logs` from `page-transitions.html`; retain the remaining paths and transition behavior.

- [ ] **Step 4: Update asset route matrices**

In `apps/site/performance-assets.test.ts`, remove `/logs` from both language/path loops and reduce the htmx expectation to `/projects` only. No production asset policy changes.

- [ ] **Step 5: Run focused tests and commit**

Run: `bun test apps/site/site.test.ts apps/site/performance-assets.test.ts`
Expected: PASS.

Commit only after the user authorizes this implementation commit:

```bash
git add apps/site/site.ts apps/site/site.test.ts apps/site/components/page-transitions.html apps/site/performance-assets.test.ts
git commit -m "feat(site): disable the Logs page and navigation"
```

### Task 2: Disable the Terminal command

**Files:**
- Modify: `apps/site/components/terminal-emulator.html:153-225`
- Test: `apps/site/terminal-completion.test.ts`

**Interfaces:**
- Consumes: the existing inline `COMMANDS` object and unknown-command behavior used by Enter handling.
- Produces: a command table with no own `logs` property; all other command names and behavior unchanged.

- [ ] **Step 1: Write failing Terminal behavior tests**

Add a test that executes `help` and asserts its output does not contain a `logs` command row, then executes `logs` and asserts the existing unknown-command error is shown and `terminal.navigations` remains empty. In the existing command-prefix test, also assert that `logs` is not completed as a known command. Keep unrelated uses of the word "logs" in sample AI questions unchanged.

- [ ] **Step 2: Run the focused test to verify it fails**

Run: `bun test apps/site/terminal-completion.test.ts`
Expected: FAIL because help advertises `logs` and the command still schedules navigation.

- [ ] **Step 3: Remove only the Logs command registrations**

Delete the `row('logs', 'go to logs')` help entry and `logs()` method. Do not modify the retained page fragments, `projects()`, `open`, command parsing or completion algorithm.

- [ ] **Step 4: Run the focused test and commit**

Run: `bun test apps/site/terminal-completion.test.ts`
Expected: PASS.

Commit only after the user authorizes this implementation commit:

```bash
git add apps/site/components/terminal-emulator.html apps/site/terminal-completion.test.ts
git commit -m "feat(site): remove the disabled Logs terminal command"
```

### Task 3: Reconcile browser checks and documentation

**Files:**
- Modify: `apps/site/tests/motion.browser.ts`
- Modify: `apps/site/tests/return-home.browser.ts:123-128`
- Modify: `apps/site/tests/path-headings.browser.ts:39-71`
- Modify: `apps/site/tests/projects-header.browser.ts:184-210`
- Modify: `apps/site/tests/README.md:55-60`
- Modify: `GLOSSARY.md:56-60`
- Modify: `docs/architecture.md:95-97`

**Interfaces:**
- Consumes: the disabled public route and Terminal command from Tasks 1–2; existing native server request flow.
- Produces: browser checks whose enabled-route matrices contain no `/logs`, plus documentation describing Logs as temporarily disabled with retained source.

- [ ] **Step 1: Convert browser coverage to enabled routes**

In `motion.browser.ts`, replace the Logs history leg with Resume ↔ Projects navigation using existing header links; use `/projects` for modified-click, external-origin and form fixtures; whitelist only the favicon console error. Remove `/logs` from the return-home, path-heading and header-audit matrices and remove the Logs API fixture/whitelist. In path headings, preserve the Projects baseline and Resume/project detail checks unchanged.

- [ ] **Step 2: Add direct HTTP browser assertions**

In `motion.browser.ts`, request `/logs` with both language cookies through the real running server and assert `response.status() === 404` and body `Not Found`. Assert every enabled page has zero `header a[href="/logs"]` elements; retain existing unrelated link/form assertions with their Projects destinations.

- [ ] **Step 3: Update the maintained descriptions**

In `GLOSSARY.md`, remove Logs from the list of Terminal-panel pages. Replace the architecture known-gap item with a concise temporarily-disabled note naming the route/header/Terminal disconnections and retained templates/translations. Remove the missing-Logs-API statement from `apps/site/tests/README.md`. Do not rewrite historical specs or plans.

- [ ] **Step 4: Run full validation**

Start or reuse the canonical local preview with `bun run preview`; if already running, use its printed `http://localhost:8613` URL. Do not change production.

Run:
- `bun run test`
- `bun run test:browser`
- `bun run lint`
- `bun run lint:boundaries`

Expected: all commands exit 0. Browser checks must issue no AI or Admin-write requests. Inspect the preview in English and Russian for the removed header item and confirm direct `/logs` is 404; use DOM assertions by default rather than visual screenshots.

- [ ] **Step 5: Commit**

Commit only after the user authorizes this implementation commit:

```bash
git add apps/site/tests/motion.browser.ts apps/site/tests/return-home.browser.ts apps/site/tests/path-headings.browser.ts apps/site/tests/projects-header.browser.ts apps/site/tests/README.md GLOSSARY.md docs/architecture.md
git commit -m "test(site): remove disabled Logs route coverage"
```
