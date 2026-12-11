CREATE TABLE "agent_avatar" (
	"user_id" text,
	"profile" text,
	"image" text NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "agent_avatar_pkey" PRIMARY KEY("user_id","profile")
);
--> statement-breakpoint
ALTER TABLE "agent_avatar" ADD CONSTRAINT "agent_avatar_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;