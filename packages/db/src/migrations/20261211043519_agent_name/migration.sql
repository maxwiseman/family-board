ALTER TABLE "agent_avatar" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "agent_avatar" ALTER COLUMN "image" DROP NOT NULL;