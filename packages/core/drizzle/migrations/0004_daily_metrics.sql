CREATE TABLE "daily_metrics" (
	"day" date NOT NULL,
	"path" text NOT NULL,
	"hits" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "daily_metrics_day_path_pk" PRIMARY KEY("day","path")
);
