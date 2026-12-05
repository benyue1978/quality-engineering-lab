ALTER TABLE "app_session" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
ALTER TABLE "app_session" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "display_name" text;
--> statement-breakpoint
UPDATE "app_user"
SET "display_name" = left(split_part("email", '@', 1), 100);
--> statement-breakpoint
ALTER TABLE "app_user" ALTER COLUMN "display_name" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "role" text DEFAULT 'user' NOT NULL;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "deactivated_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
ALTER TABLE "health_check" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
ALTER TABLE "health_check" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "app_user_role_check" CHECK ("role" in ('user', 'admin'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.set_app_record_timestamps() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.created_at := OLD.created_at;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER app_session_timestamps_before_update
BEFORE UPDATE ON public.app_session
FOR EACH ROW EXECUTE FUNCTION public.set_app_record_timestamps();
--> statement-breakpoint
CREATE TRIGGER app_user_timestamps_before_update
BEFORE UPDATE ON public.app_user
FOR EACH ROW EXECUTE FUNCTION public.set_app_record_timestamps();
--> statement-breakpoint
CREATE TRIGGER health_check_timestamps_before_update
BEFORE UPDATE ON public.health_check
FOR EACH ROW EXECUTE FUNCTION public.set_app_record_timestamps();
--> statement-breakpoint
REVOKE ALL ON TABLE public.app_user FROM PUBLIC;
--> statement-breakpoint
REVOKE DELETE ON TABLE public.app_user FROM lab_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE public.app_user TO lab_runtime;
