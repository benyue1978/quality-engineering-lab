CREATE TABLE "company" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_name_nonempty" CHECK ("company"."name" ~ '[^[:space:]]')
);
--> statement-breakpoint
CREATE TABLE "contact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_name_nonempty" CHECK ("contact"."name" ~ '[^[:space:]]')
);
--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_owner_user_id_app_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_created_by_user_id_app_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_company_id_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_created_by_user_id_app_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "company_owner_user_id_idx" ON "company" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "contact_company_id_idx" ON "contact" USING btree ("company_id");--> statement-breakpoint
CREATE TRIGGER company_timestamps_before_update
BEFORE UPDATE ON public.company
FOR EACH ROW EXECUTE FUNCTION public.set_app_record_timestamps();
--> statement-breakpoint
CREATE TRIGGER contact_timestamps_before_update
BEFORE UPDATE ON public.contact
FOR EACH ROW EXECUTE FUNCTION public.set_app_record_timestamps();
--> statement-breakpoint
REVOKE ALL ON TABLE public.company, public.contact FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE public.company, public.contact TO lab_runtime;
