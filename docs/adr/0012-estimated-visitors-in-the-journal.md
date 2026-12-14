---
status: accepted
date: 2026-12-14
source: docs/superpowers/specs/2026-12-14-visit-journal-design.md
---

# Group visits by the same estimate used in Audience

The owner wants to see return visits across an entire reporting period. The journal groups retained visits by the exact pair of normalized IP address and stored User-Agent. Each visit without a known IP stands alone and contributes no estimated visitor to Audience. Grouping happens at read time, so the estimate leaves no persistent visitor identifier after the underlying visits expire.

An IP alone would combine different browsers on a shared network. A persistent tracking cookie could connect visits across network changes at the cost of introducing a new identifier. The owner accepts that one browser can appear twice after switching networks and that two people sharing the same IP and User-Agent can appear together. The journal describes technical observations and cannot establish anyone's identity.
