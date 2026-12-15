---
status: accepted
date: 2026-12-14
source: docs/superpowers/specs/2026-12-14-pantheon-analytics-design.md
---

# Link repeat visits and Terminal conversations to a browser

The owner wants to review Terminal conversations alongside repeat visits in Admin. Two visitors on the same network can share an IP address and User-Agent, so the existing audience estimate cannot safely associate conversations with a visitor profile.

The proposed first release begins detailed collection on the first eligible page load without a consent banner. It records navigation, clicks, time on site, IP address, device and available geography. The footer links to a privacy notice. Before the visitor sends a question, the Terminal explains that questions and replies are saved and can be read by the owner and Zeus.

The site issues a random first-party browser identifier in a cookie valid for 30 days. This revises the [original decision to avoid analytics cookies](../superpowers/specs/2026-12-11-admin-visitor-analytics-design.md#non-goals). Without that identifier the site never links visits or conversations by IP address, User-Agent or fingerprint.

Clearing the cookie, switching browsers or reaching expiry breaks the link. A shared browser can still combine activity from different people. Views from browsers that block the cookie count towards anonymous totals only. Signed-in owner activity, known bots and monitoring checks are excluded.

The new collector replaces the old per-request journal writer. Both the master collection flag and the new profile flag must be enabled. An upgrade with only the old flag pauses detailed writes and keeps anonymous counts and historical reads working. There is no fallback to IP-based collection. Only a confirmed cookie permits durable details or a GeoIP lookup.

Count each observed profile once per reporting window. Historical estimates based on IP address and User-Agent remain separate. Daily counts cannot recover distinct visitors across several days once detailed records expire.

The site retains each detailed record for 30 days from the event, including IP address, device, geography, navigation, clicks and Terminal questions and replies. A return visit never extends that period. Only anonymous statistics remain for up to 12 calendar months, without message text or identifiers that could reconstruct a profile.

Before enabling this design in production, complete the [privacy review](../../infra/DEPLOYMENT.md#visit-collection-and-privacy) for the cookie, detailed collection, conversation storage and access through Pantheon. If any collection requires prior consent, keep it disabled until that consent can be obtained.
