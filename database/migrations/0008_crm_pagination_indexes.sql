CREATE INDEX "company_owner_name_id_idx" ON "company" USING btree ("owner_user_id","name","id");--> statement-breakpoint
CREATE INDEX "contact_company_name_id_idx" ON "contact" USING btree ("company_id","name","id");
