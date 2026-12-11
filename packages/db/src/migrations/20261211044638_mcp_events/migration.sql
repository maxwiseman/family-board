CREATE TABLE "family_event_subscription" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"name" text NOT NULL,
	"args" jsonb NOT NULL,
	"callback" text,
	"secret" text,
	"previous_secret" text,
	"previous_secret_until" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"active_since" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"pending_operation" text,
	"pending_until" timestamp with time zone,
	"last_attempt_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "family_event_subscription_owner_idx" ON "family_event_subscription" ("user_id","client_id");--> statement-breakpoint
ALTER TABLE "family_event_subscription" ADD CONSTRAINT "family_event_subscription_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "family_event_subscription" ADD CONSTRAINT "family_event_subscription_client_id_oauth_client_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "oauth_client"("client_id") ON DELETE CASCADE;