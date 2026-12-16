DROP INDEX "messages_customer_id_index";--> statement-breakpoint
CREATE INDEX "messages_customer_id_created_at_index" ON "messages" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "messages_unread_customer_index" ON "messages" USING btree ("customer_id") WHERE read_at is null;--> statement-breakpoint
CREATE INDEX "reservations_active_professional_date_index" ON "reservations" USING btree ("professional_id","date") WHERE cancelled_at is null;--> statement-breakpoint
CREATE INDEX "sessions_user_id_index" ON "sessions" USING btree ("user_id");
