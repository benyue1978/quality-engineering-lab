ALTER TABLE "company" ADD COLUMN "idempotency_key" uuid;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "idempotency_key" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "company_owner_idempotency_key_idx" ON "company" USING btree ("owner_user_id","idempotency_key") WHERE "company"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "contact_creator_idempotency_key_idx" ON "contact" USING btree ("created_by_user_id","idempotency_key") WHERE "contact"."idempotency_key" IS NOT NULL;