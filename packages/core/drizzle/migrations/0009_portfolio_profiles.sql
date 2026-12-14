CREATE TABLE "portfolio_counters" (
	"segment" integer NOT NULL,
	"day" date NOT NULL,
	"path" text NOT NULL,
	"hits" integer NOT NULL,
	CONSTRAINT "portfolio_counters_segment_day_path_pk" PRIMARY KEY("segment","day","path")
);
--> statement-breakpoint
CREATE TABLE "portfolio_days" (
	"segment" integer NOT NULL,
	"day" date NOT NULL,
	"partial" boolean DEFAULT false NOT NULL,
	"totals" jsonb,
	CONSTRAINT "portfolio_days_segment_day_pk" PRIMARY KEY("segment","day")
);
--> statement-breakpoint
CREATE TABLE "portfolio_events" (
	"profile" text NOT NULL,
	"id" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"kind" text NOT NULL,
	"path" text NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "portfolio_events_profile_id_pk" PRIMARY KEY("profile","id")
);
--> statement-breakpoint
CREATE TABLE "portfolio_segments" (
	"id" serial PRIMARY KEY NOT NULL,
	"starts" timestamp with time zone NOT NULL,
	"zone" text NOT NULL,
	"profiles" boolean NOT NULL,
	CONSTRAINT "portfolio_segments_starts_unique" UNIQUE("starts")
);
--> statement-breakpoint
CREATE INDEX "portfolio_time" ON "portfolio_events" USING btree ("at");--> statement-breakpoint
CREATE INDEX "portfolio_profile" ON "portfolio_events" USING btree ("profile","at");