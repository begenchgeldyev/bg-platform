# Temporarily disable Logs

## Approved scope

Hide Logs from visitors while retaining its implementation in the repository. The English and Russian page fragments, navigation translations and existing content are not deleted.

A direct request to `/logs` must return 404 in either language. No redirect, feature flag, configuration setting, API route or replacement page is introduced.

## Disconnection points

- Remove the `/logs` entry from `PAGE_CONFIGS`. The existing unknown-path fallback in `renderPage()` then returns 404 through the normal request flow.
- Remove the Logs header link and the now-unused `logs` navigation-key variant.
- Remove the Terminal `logs` command and its help entry. Other Terminal commands, completion behavior and AI messaging remain unchanged.
- Remove `/logs` from speculation-rule prerender hints.
- Remove obsolete `/api/logs` request whitelisting that exists only for the now-disabled page. Keep any unrelated use of `/logs` as a local browser-test destination only where a replacement destination is needed to retain the behavior under test.
- Update public-page, Terminal, performance and browser checks to cover only enabled routes.

Retain `apps/site/pages/logs.html`, `logs.ru.html`, their translations and navigation labels as inactive implementation assets. No content redesign or file relocation is needed.

## Documentation

Update `GLOSSARY.md` so the Terminal no longer describes Logs as an active page. Replace the architecture note about the missing Logs API with a short note that Logs is temporarily disabled at its route, navigation and Terminal entry points while its implementation remains in source.

No ADR or feature-toggle mechanism is necessary: this is a reversible removal of existing registrations, not a new architectural capability.

## Verification

Use focused Bun tests to establish that:

- `/logs` returns 404 for English and Russian direct requests, including the normal server request flow.
- Enabled English and Russian pages have no Logs header link.
- The Terminal does not advertise or execute `logs`, while existing Projects and Resume commands still work.

Update existing SSR and browser route matrices so they no longer expect the disabled page. Run the full root test suite, browser checks, lint and dependency-boundary checks. Use the canonical local preview for browser verification if a server is not already available. Do not access production, write through Admin or issue AI requests.

## Non-goals

- No deletion of Logs templates or translations.
- No Logs API implementation.
- No permanent archive, redirect or replacement landing page.
- No changes to Projects, Resume, authorization, database or AI behavior.
