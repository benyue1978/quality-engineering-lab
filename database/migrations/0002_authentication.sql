CREATE TABLE "app_session" (
	"session_id_hash" varchar(64) PRIMARY KEY NOT NULL,
	"session_data" jsonb NOT NULL,
	"generation" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_user" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE INDEX "app_session_expires_at_idx" ON "app_session" USING btree ("expires_at");
--> statement-breakpoint
REVOKE ALL ON TABLE public.app_user FROM PUBLIC;
REVOKE ALL ON TABLE public.app_session FROM PUBLIC;
GRANT SELECT ON TABLE public.app_user TO lab_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_session TO lab_runtime;
