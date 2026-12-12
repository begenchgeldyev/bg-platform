UPDATE "projects" AS p
SET "github_url" = seed.github_url,
    "content" = seed.body
FROM (VALUES
  (
    'bg-platform',
    'https://github.com/begenchgeldyev/bg-platform',
    '<p>A server-rendered personal portfolio built with Bun, TypeScript and HTMX.</p><p>Its editable PostgreSQL project catalog supports project administration, and the terminal uses the Vercel AI SDK for direct AI chat.</p>',
    '<p>Source code: <a href="https://github.com/begenchgeldyev/bg-platform" target="_blank" rel="noopener noreferrer">GitHub — bg-platform</a></p>'
  ),
  (
    'Pantheon',
    'https://github.com/begenchgeldyev/pantheon',
    '<p>An OpenClaw agent household connected through Telegram, with persona and workspace templates.</p><p>Per-agent reminder helpers, morning standup intake and a laptop helper support daily routines. Bash, Python and systemd tooling support reliability.</p>',
    '<p>Source code: <a href="https://github.com/begenchgeldyev/pantheon" target="_blank" rel="noopener noreferrer">GitHub — Pantheon</a></p>'
  )
) AS seed(name, github_url, body, source_paragraph)
WHERE p."name" = seed.name
  AND p."content" = (seed.body || seed.source_paragraph)
  AND (p."github_url" IS NULL OR p."github_url" ~ '^[[:space:]]*$');
