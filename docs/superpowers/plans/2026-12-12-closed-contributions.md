# Closed Contributions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show eligible closed, unmerged pull requests in the Projects page's Contributions list.

**Architecture:** Add a third status in GitHub result normalization, then use it directly in the existing JSON and localized HTML responses. No additional queries or client logic.

**Tech Stack:** Bun, TypeScript, htmx, CSS, `bun:test`.

**Spec:** [Closed contributions design](../specs/2026-12-12-closed-contributions-design.md)

## Global Constraints

- Keep the public, external-repository, owner-authored GitHub search unchanged. Apply the same rules to every result; do not special-case t3code or look up replacement PRs.
- Sort the combined list by date, newest first, and keep the existing 12-row limit. The summary counts the rows and distinct repositories shown.
- Leave caching, GitHub timeouts, retry behavior, and error responses unchanged.

## Review Focus

- `closed` with a merge timestamp stays `merged` (existing keeps-merged test).
- An omitted `merged_at` in GitHub search still allows `closed` (new closed test).
- A closed PR without a creation date remains excluded (extend malformed test).
- Unknown or missing states without a merge timestamp remain excluded (extend malformed test).
- A closed PR competes with open and merged PRs for the existing cap, using creation rather than update/closure date (extend sort test).

---

### Task 1: Normalize and display closed pull requests

**Files:**
- `apps/site/contributions/contributions.ts`: classify GitHub results.
- `apps/site/contributions/contributions.controller.ts`: map each status to its class and translation key.
- `apps/site/i18n.ts`, `apps/site/components/projects/contributions.html`: add the localized label and neutral badge style.
- `apps/site/contributions/contributions.test.ts`: cover normalization and JSON/HTML output.
- `GLOSSARY.md`, `docs/architecture.md`, `docs/adr/0011-contributions-fetched-from-github.md`: document the updated rule.

**Interfaces:** Keep `normalizeContributions(payload: unknown, limit?: number): Contribution[]` and `ContributionsController.get(req: Request): Promise<Response>`. Widen `ContributionStatus` to `'merged' | 'open' | 'closed'`.

- [ ] **Write the failing tests.** Replace the old exclusion test with `keeps closed unmerged pull requests with their creation date`, using `rawOpen({ state: 'closed', created_at: '2023-04-02T09:00:00Z' })` with both `{ merged_at: null }` and `{}` as `pull_request`; assert `toEqual([contribution({ date: '2023-04-02T09:00:00Z', status: 'closed' })])` for each. Replace the old closed-only exclusions in the malformed test with a closed PR missing `created_at`, a PR with `state: 'unknown'`, and one without a state; keep `toEqual([])`. Make #3 in the mixed sort test `closed` and give it `updated_at: '2026-12-12T00:00:00Z'`; keep `toEqual([2, 3])` for numbers and assert `toEqual(['open', 'closed'])` for statuses. Retitle the query test to remove the open/merged claim without changing its assertions.
- [ ] **Extend response tests.** Add a closed PR in its own repository to the English HTML case; assert `<span class="status status-closed">closed</span>`, its original link, `3 PRs / 3 repositories`, and three rows. Add a closed PR in the same repository to the Russian HTML case; assert `<span class="status status-closed">закрыт</span>` and `3 PR / 1 репозиторий`. Use `contribution({ status: 'closed' })` in the plain JSON response and its expected payload.
- [ ] **Run the focused tests red.** `bun test apps/site/contributions/contributions.test.ts` must fail on the missing closed contribution and incorrect closed badge output.
- [ ] **Implement normalization and UI.** Keep merge precedence; without a merge date, return `null` unless `item.state` is `open` or `closed` and `created_at` is usable. Preserve that narrowed state as the status. Add an exhaustive translation key map in the controller, `statusClosed: 'closed'` / `'закрыт'` in the dictionaries, and `status-closed` with the documented muted text and outline-variant colors. Do not change the existing badge geometry.
- [ ] **Update documentation.** Describe Contributions as public PRs authored by the owner in other people's repositories, with open, merged, and closed statuses; distinguish the date for merged PRs from the creation date for all others.
- [ ] **Verify and commit.** Run the focused suite again, `bun run test`, `bun run lint`, and `git diff --check`; expect zero failures, lint errors, or whitespace issues attributable to the change. From the repository root, confirm the real result via `bun -e 'import { createGitHubContributionsFetcher } from "./apps/site/contributions/contributions.ts"; const rows = await createGitHubContributionsFetcher()(); const pr = rows.find(row => row.url === "https://github.com/pingdotgg/t3code/pull/54276"); if (pr?.status !== "closed") throw new Error("Expected t3code #54276 to be closed"); console.log(pr);'`. Commit the task files with `feat(site): show closed contributions` after verification.
