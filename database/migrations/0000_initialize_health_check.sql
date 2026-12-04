CREATE TABLE "health_check" (
	"id" integer PRIMARY KEY NOT NULL,
	CONSTRAINT "health_check_singleton" CHECK ("health_check"."id" = 1)
);
--> statement-breakpoint
INSERT INTO "health_check" ("id") VALUES (1);
