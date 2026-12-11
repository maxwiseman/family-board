CREATE TABLE "family_private_attachment" (
	"id" text PRIMARY KEY,
	"path" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "family_private_channel" (
	"path" text PRIMARY KEY,
	"name" text NOT NULL,
	"owner_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "family_private_channel_member" (
	"path" text,
	"user_id" text,
	CONSTRAINT "family_private_channel_member_pkey" PRIMARY KEY("path","user_id")
);
--> statement-breakpoint
CREATE INDEX "family_private_channel_member_user_idx" ON "family_private_channel_member" ("user_id");--> statement-breakpoint
ALTER TABLE "family_private_channel" ADD CONSTRAINT "family_private_channel_owner_id_user_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "family_private_channel_member" ADD CONSTRAINT "family_private_channel_member_lk5WEx6rnB6s_fkey" FOREIGN KEY ("path") REFERENCES "family_private_channel"("path") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "family_private_channel_member" ADD CONSTRAINT "family_private_channel_member_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;