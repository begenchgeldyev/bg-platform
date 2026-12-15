# Production deployment

Run Compose from the repository root on the VPS. Only Caddy publishes host
ports (TCP 80 and 443); neither PostgreSQL nor the app publishes a host port.
Use `docker compose exec` for database maintenance, not a public database port.

## Root-only configuration

Keep `infra/.env` and `infra/site.env` untracked and mode `0600`; the repository
directory on the VPS is root-only. Never put real credentials in Git or logs.

`infra/.env` supplies Compose interpolation:

- `POSTGRES_PASSWORD`: a strong, unique initial PostgreSQL password.
- `GIT_SHA`: the full deployed source commit (an exported CI value overrides it).
- `BUN_IMAGE`, `POSTGRES_IMAGE`, `CADDY_IMAGE`: immutable `repository@sha256:…`
  references. The initial VPS deployment records its exact pins here.

`infra/site.env` supplies the app environment:

- `DATABASE_URL=postgres://begench:<same-password>@postgres:5432/begenchgeldyev`
- `ADMIN_SECRET`: a separate strong random admin password/session signing key.
- `PORT=8613`
- `OPENAI_API_KEY=`: optional; the site works without AI access.
- `VISITS_GEOIP_ENABLED=0`: optional external GeoIP, off by default. See the
  activation checks below before setting it to `1`.

Changing `POSTGRES_PASSWORD` alone does not change an existing database role's
password. Changing `ADMIN_SECRET` invalidates existing admin sessions.

## Visit collection and privacy

Apply migrations 0009 and 0010 before replacing the site. Leave the new settings empty or disabled initially. With only `VISITS_ENABLED=1` the upgrade pauses detailed writes. Anonymous page and PDF counters, historical reads and maintenance continue.

Review both versions of `/privacy` and the disclosure before each Terminal input. Check consent requirements for the actual deployment, including cookies, IP addresses, active time and full conversations. Review the model provider, Telegram copies and database backups separately. The implementation has no banner. Leave detailed collection off until the review permits this configuration. Details expire after 30 days and anonymous daily totals after 12 calendar months.

To enable profiles set both `VISITS_ENABLED=1` and `VISITS_PROFILES_ENABLED=1` and provide a separate random `VISITS_PROFILE_SECRET` of at least 32 characters. To pause, unset either flag and recreate the site. Eligible page responses will expire old profile cookies. Changing the signing secret breaks linkage to prior profiles. Check that the old UTC journal stays read-only and the new counter series appears separately in Admin.

## Pantheon

Use separate random values of at least 32 characters, such as independent outputs from `openssl rand -hex 32`. Keep them out of source, images, request URLs and logs. Empty or duplicated route credentials disable the corresponding routes. Do not share the profile signing secret, Admin password or database credentials with Pantheon.

| Site setting | Pantheon file under `~/.config/pantheon/` | Activation check |
| --- | --- | --- |
| `PANTHEON_EVENTS_TOKEN` | `portfolio-events` | Independent host, working System Agent sender, writable persistent SQLite volume and verified cursor continuity across replacement |
| `PANTHEON_CHECK_TOKEN` | `portfolio-check` | Event feed healthy and provider has accepted the fixed 32-token budget in an approved test |
| `PANTHEON_ANALYTICS_TOKEN` | `portfolio-token` | Owner-only gateway verified with synthetic messages, no leakage to logs, memory, other agents or restored backups |

Stage checks in table order. Public HTTPS checks need no site credential. Production Compose supplies `PANTHEON_JOURNAL`. The journal opens only when event monitoring has a configured token. Verify that webhook and reverse proxy logs omit authorization headers and bodies. Use a disposable environment for outage and replay tests. Check the first sender attempt within five seconds under healthy conditions, then inspect the receipt independently. Production activation and simulated host loss require a separate release decision.

For rollback stop the affected Pantheon consumer first, revoke that credential and recreate the site. Preserve the journal and monitor state. Stop the old site writer before changing measurement mode. Keep the migration and cleanup running. If UTC counters are needed, set `PORTFOLIO_ZONE=UTC` with detailed collection paused. Each transition creates a separate segment. Restore the default by unsetting the override. The collector updates its heartbeat once a minute. A gap over two minutes or a lost write marks affected days incomplete. UTC counters show their own bucket boundaries. Only complete buckets can be assigned to a requested range.

## Optional GeoIP and privacy

GeoIP additionally requires `VISITS_GEOIP_ENABLED=1` and a confirmed profile. Keep that setting off to avoid external IP lookups.

No provider credentials are needed.

When enabled, the server sends the visitor's normalized public IP address as
the final path segment of `GET https://free.freeipapi.com/api/v1/json/{ip}`,
after storing the visit. It sends no visitor page URL or path, query string,
referrer, User-Agent, cookies, or request body, and does not follow redirects.
FreeIPAPI can see the server's egress IP and may log requests, including the
submitted visitor IP. Only country and city from the response can be stored
with the visit.

Before enabling in production:

- Review FreeIPAPI's [API reference](https://freeipapi.com/docs/api-reference/get-ip-info),
  [rate limits](https://freeipapi.com/rate-limit),
  [caching example](https://freeipapi.com/blog/posts/how-to-use-freeipapi-in-your-rust-project-with-caching),
  [terms](https://freeipapi.com/terms), and [privacy policy](https://freeipapi.com/privacy).
  The example shows in-memory caching but does not confirm permission to store
  returned geography for 30 days or explain how submitted visitor IPs are
  handled. Confirm both with the provider before activation.
- Determine the applicable privacy and disclosure requirements. Before sending
  any IPs, update the public privacy notice to explain the data sent, why it is
  sent, the provider's possible request logging, and applicable retention.
- Confirm local retention and backup policies cover this data. Raw PostgreSQL
  visit rows, including IPs and any returned geography, are pruned on the
  30-day retention schedule. This does not delete copies in backups or
  snapshots; review their expiry, access, and restore handling separately.

## Deployment order

```sh
export GIT_SHA="$(git rev-parse HEAD)"
docker compose -f infra/compose.yml config --quiet
docker compose -f infra/compose.yml build site
docker compose -f infra/compose.yml up -d --wait postgres
docker compose -f infra/compose.yml run --rm --no-deps \
  -w /usr/src/app/packages/core site bun run db:migrate
docker compose -f infra/compose.yml up -d --wait
```

The image includes Drizzle Kit, its configuration, and the checked-in migrations.
The migration journal makes repeated `db:migrate` invocations safe; migrations
must succeed before replacing the site container. Do not generate migrations,
use `db:push`, or automatically seed on ordinary deployments.

### Storage failures before a build

The deployment checks the checkout filesystem for at least 1 GiB available and
1,024 free inodes before changing Git configuration or fetching. This is a
minimum safety check, not a guarantee that a Docker build will fit.

A Git error such as `failed to write new configuration file .git/config.lock`
can mean a full filesystem, not a stale lock. Inspect `df -h`, `df -i`, mount
state and file ownership before deleting locks or changing permissions. Do not
print `infra/.env`, `infra/site.env` or credential files while diagnosing.

After the dedicated policy below is installed on the VPS, syslog uses daily
rotation with a `50M` maximum-size trigger checked hourly, seven compressed
archives and the standard rsyslog reopen hook. The threshold is checked
periodically; it is not a hard cap between checks. Seven archives means seven
rotations, not necessarily seven days. Other logs retain their existing
policies. Use logrotate rather than a cron job that
deletes an active log: unlinking an open file may not reclaim space and can
discard diagnostics without safely reopening the logger.

The versioned configuration templates are `infra/logrotate/syslog.conf` and
`infra/systemd/syslog-logrotate.{service,timer}`. During server provisioning,
install the policy as `/etc/logrotate-syslog.conf` (outside the global include
directory), and remove only `/var/log/syslog` from the existing rsyslog stanza
in `/etc/logrotate.d/rsyslog`. Leave the other paths/directives and global
`logrotate.timer` unchanged. Install the two units in `/etc/systemd/system/`.
The dedicated service uses `/var/lib/logrotate/syslog-bounded.status`; use that
same state file for manual invocations to preserve locking/history.
Its standalone policy explicitly retains the VPS's global `su root adm`
identity because it does not inherit `/etc/logrotate.conf` defaults; the new
active log is still created as `syslog:adm`.

Back up the affected configuration before changing it, ensure no rotation is
running, and validate before activation:

```sh
logrotate --debug /etc/logrotate.conf
logrotate --debug --state /var/lib/logrotate/syslog-bounded.status /etc/logrotate-syslog.conf
systemd-analyze verify /etc/systemd/system/syslog-logrotate.service /etc/systemd/system/syslog-logrotate.timer
systemctl daemon-reload
systemctl start syslog-logrotate.service
systemctl enable --now syslog-logrotate.timer
systemctl list-timers syslog-logrotate.timer
```

Before the first rotation of an already-large log, check free space: compression
writes the archive before releasing the original file's blocks. If necessary,
measure compressed output with `gzip -c /var/log/syslog | wc -c` without writing
an extra archive, and retain room for concurrent growth. Do not force rotation
or truncate the active log to bypass a capacity problem. Confirm the service
succeeded, the new active file is owned by `syslog:adm`, rsyslog reopened it,
and the next timer run is scheduled. For rollback, disable the dedicated timer,
wait for rotation to finish, restore the original stanza, then disable/remove
the dedicated policy and units. Never leave both policies rotating syslog.

For emergency recovery, inspect archive metadata/open references and
`docker system df` first. Removing a specifically approved closed archive or
unused build cache is different from deleting application data. Never
automatically prune volumes, stop containers, delete swapfiles or remove files
belonging to another application. Freeing space does not by itself prove that
deployment recovered: verify the successful run and its target SHA afterward.

For **initial provisioning only**, after migrations:

```sh
docker compose -f infra/compose.yml run --rm --no-deps \
  -w /usr/src/app/packages/core site bun run db:seed
```

This creates the owner, initial authorization policy, and portfolio projects.
The initial seed is idempotent by project name, but a renamed seed project could
be added again; it is not an automatic synchronization mechanism.

`infra/Dockerfile.production` installs the frozen Bun workspace and includes
the inherited root TypeScript configuration for consistent compiler settings. Its
base runtime can be pinned without modifying application code. The image label
and `/api/version` carry `GIT_SHA`. App and database healthchecks control startup
order; all services restart unless explicitly stopped, with bounded Docker logs.

## DNS and TLS

The Caddy configuration is for `begenchgeldyev.com` and
`www.begenchgeldyev.com`; www redirects to the apex. Point DNS at the new VPS,
including removing stale AAAA records if IPv6 is not configured. Caddy obtains
trusted certificates automatically once ACME can reach this host. HTTP 308
redirects alone prove HTTP routing, not that DNS or trusted HTTPS is ready.
The Caddy container also has an HTTP readiness listener on its own loopback
port 8080. It is not published on the host and is used only by its healthcheck
to verify the reverse-proxy path independently of DNS and certificate issuance.

Admin login is at `/admin`, password-only. The initial credential is available
to root in `/root/bg-platform-admin-credentials.txt` on the VPS. Retrieve it
privately over SSH or SCP; never paste it in deployment output.
