ALTER TABLE "family_private_channel" ADD COLUMN "direct_member_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "family_dm_pair_idx" ON "family_private_channel" ("owner_id","direct_member_id");--> statement-breakpoint
ALTER TABLE "family_private_channel" ADD CONSTRAINT "family_private_channel_direct_member_id_user_id_fkey" FOREIGN KEY ("direct_member_id") REFERENCES "user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "family_private_channel" ADD CONSTRAINT "family_dm_member_order" CHECK ("owner_id" COLLATE "C" < "direct_member_id");
--> statement-breakpoint
-- Older deployments know only about editable private channels. Reject their
-- membership writes before they can synchronize a wider Board grant. Cascading
-- deletes are allowed once the parent conversation has been deleted.
CREATE FUNCTION family_guard_direct_members() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP <> 'INSERT' AND EXISTS (
		SELECT 1 FROM family_private_channel
		WHERE path = OLD.path AND direct_member_id IS NOT NULL
	) THEN
		RAISE EXCEPTION 'Cannot remove a direct message participant' USING ERRCODE = '23514';
	END IF;
	IF TG_OP <> 'DELETE' AND EXISTS (
		SELECT 1 FROM family_private_channel
		WHERE path = NEW.path AND direct_member_id IS NOT NULL
		  AND NEW.user_id NOT IN (owner_id, direct_member_id)
	) THEN
		RAISE EXCEPTION 'Cannot add a direct message participant' USING ERRCODE = '23514';
	END IF;
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER family_guard_direct_members
AFTER INSERT OR UPDATE OR DELETE ON family_private_channel_member
FOR EACH ROW EXECUTE FUNCTION family_guard_direct_members();
