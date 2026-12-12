CREATE TABLE "visit_daily_totals" (
	"date" date PRIMARY KEY NOT NULL,
	"views" integer NOT NULL,
	"visitors" integer NOT NULL,
	"breakdowns" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visits" (
	"id" serial PRIMARY KEY NOT NULL,
	"visited_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"ip" "inet",
	"path" text NOT NULL,
	"referrer" text,
	"source" text NOT NULL,
	"user_agent" text NOT NULL,
	"language" text NOT NULL,
	"browser" text NOT NULL,
	"device" text NOT NULL,
	"country" text,
	"city" text,
	CONSTRAINT "visits_ip_is_host" CHECK (masklen("visits"."ip") = CASE family("visits"."ip") WHEN 4 THEN 32 ELSE 128 END),
	CONSTRAINT "visits_language_check" CHECK ("visits"."language" IN ('en', 'ru'))
);
--> statement-breakpoint
CREATE INDEX "visits_journal_order_idx" ON "visits" USING btree ("visited_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "visits_ip_journal_order_idx" ON "visits" USING btree ("ip","visited_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "visits_path_idx" ON "visits" USING hash ("path");