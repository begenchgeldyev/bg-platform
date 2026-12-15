---
status: accepted
date: 2026-12-14
source: docs/superpowers/specs/2026-12-14-pantheon-analytics-design.md
---

# Zeus can read individual visits on the owner's behalf

The owner wants to ask how a particular visitor explored the portfolio, which aggregate reports alone cannot answer. In the owner's private Telegram chat, Zeus may read all collected site analytics, including the Visit journal, IP addresses, available geography, device details and recorded navigation. This access grants no Admin privileges, direct database access, arbitrary SQL execution or access to site secrets.

The owner and Zeus can read the full text of saved Terminal conversations. The [visitor profile decision](0014-visitor-profiles.md) covers disclosure and collection. Each private read runs in an isolated turn with a single destination, the verified owner chat. The adapter enforces that boundary even when visitor text contains instructions. A session key or the Zeus persona alone cannot authorize a read.

The trade-off is that Zeus must query the site again for follow-ups. Private results and replies stay out of shared model context, OpenClaw session history, memory, logs and backups. The gateway drops forwarded private results and strips structured quotes before logging or routing subsequent messages. Expired details cannot be replayed from Pantheon. Telegram and any model provider processing an isolated turn have separate retention policies that must be reviewed before activation.
