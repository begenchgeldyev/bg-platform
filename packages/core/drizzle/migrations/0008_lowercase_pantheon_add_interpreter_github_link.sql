LOCK TABLE "projects" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
UPDATE "projects"
SET "name" = 'pantheon'
WHERE "name" = 'Pantheon'
  AND (SELECT count(*) FROM "projects" WHERE "name" = 'Pantheon') = 1
  AND NOT EXISTS (SELECT 1 FROM "projects" WHERE "name" = 'pantheon');
--> statement-breakpoint
UPDATE "projects"
SET "github_url" = 'https://github.com/begenchgeldyev/interpreter'
WHERE "name" = 'Interpreter'
  AND "image" = '/public/projects/interpreter-pixel.png'
  AND ("github_url" IS NULL OR "github_url" ~ '^[[:space:]]*$');
