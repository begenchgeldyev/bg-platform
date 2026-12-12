# Show closed pull requests in Contributions

## Goal

The Projects page currently omits public pull requests that the owner authored in other repositories if they closed without merging. Show those PRs as `closed`, including [t3code #54276](https://github.com/pingdotgg/t3code/pull/54276). Its changes landed through a different author's PR; the portfolio should link to the owner's original PR and report its actual GitHub status.

## Behavior

- Keep the public, external-repository, owner-authored GitHub search unchanged. Apply the same rules to every result; do not special-case t3code or look up replacement PRs.
- A PR with a GitHub merge timestamp is `merged` and keeps its merge date. Otherwise, an `open` or `closed` PR uses its creation date; other states and malformed results remain excluded.
- Sort the combined list by date, newest first, and keep the existing 12-row limit. The summary counts the rows and distinct repositories shown.
- Return `closed` in `/api/contributions` JSON and render a neutral badge in the existing row layout (`closed` in English and `закрыт` in Russian). Keep existing labels and styles for `open` and `merged`.
- Leave caching, GitHub timeouts, retry behavior, and error responses unchanged. Update the glossary, architecture guide, and contributions ADR to reflect the display rule.

## Verification

Test that closed-unmerged PRs are included and sorted by creation date, merged PRs still take precedence over their GitHub `closed` state, and unknown states are excluded. Verify that the API and both page languages expose the closed status. Run the existing tests and check the current GitHub results through the updated normalization to confirm that t3code #54276 appears as `closed`.
