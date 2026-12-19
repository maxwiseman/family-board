import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	index,
	jsonb,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core";

import { oauthClient, user } from "./auth";

/**
 * How one member's agent (`claude`, `dots`, ...) presents itself: a display name, a color, and a
 * profile picture (a small image data URL), each set by the agent over MCP or by the member
 * in settings. The table keeps its original name, from when it only held pictures.
 */
export const agentProfile = pgTable(
	"agent_avatar",
	{
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		profile: text("profile").notNull(),
		name: text("name"),
		/** OKLCH hue and chroma, "264.1 0.18"; lightness is set per theme so it stays legible. */
		color: text("color"),
		image: text("image"),
		avatarCrop: boolean("avatar_crop").default(true).notNull(),
		updatedAt: timestamp("updated_at").defaultNow().notNull(),
	},
	(table) => [primaryKey({ columns: [table.userId, table.profile] })],
);

/** Verified MCP webhook grants. Pending verification never changes an active grant. */
export const eventSubscription = pgTable(
	"family_event_subscription",
	{
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		clientId: text("client_id")
			.notNull()
			.references(() => oauthClient.clientId, { onDelete: "cascade" }),
		name: text("name").notNull(),
		args: jsonb("args").$type<Record<string, unknown>>().notNull(),
		// Encrypted authenticated URL and signing keys. No access tokens are stored.
		callback: text("callback"),
		secret: text("secret"),
		previousSecret: text("previous_secret"),
		previousSecretUntil: timestamp("previous_secret_until", {
			withTimezone: true,
		}),
		verifiedAt: timestamp("verified_at", { withTimezone: true }),
		activeSince: timestamp("active_since", { withTimezone: true }),
		expiresAt: timestamp("expires_at", { withTimezone: true }),
		pendingOperation: text("pending_operation"),
		pendingUntil: timestamp("pending_until", { withTimezone: true }),
		lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
	},
	(table) => [
		index("family_event_subscription_owner_idx").on(
			table.userId,
			table.clientId,
		),
	],
);

/** Only accounts (never agent identities) own and join private channels. */
export const privateChannel = pgTable(
	"family_private_channel",
	{
		path: text("path").primaryKey(),
		name: text("name").notNull(),
		ownerId: text("owner_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		// For a DM these columns store the sorted pair. Neither account manages it.
		directMemberId: text("direct_member_id").references(() => user.id, {
			onDelete: "cascade",
		}),
	},
	(table) => [
		check(
			"family_dm_member_order",
			sql`${table.ownerId} COLLATE "C" < ${table.directMemberId}`,
		),
		uniqueIndex("family_dm_pair_idx").on(table.ownerId, table.directMemberId),
	],
);

export const privateChannelMember = pgTable(
	"family_private_channel_member",
	{
		path: text("path")
			.notNull()
			.references(() => privateChannel.path, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.path, table.userId] }),
		index("family_private_channel_member_user_idx").on(table.userId),
	],
);

/** Private uploads keep their original channel; they cannot be attached to other channels. */
export const privateAttachment = pgTable("family_private_attachment", {
	id: text("id").primaryKey(),
	// Intentionally no cascading FK: deleting a channel must not turn its files public.
	path: text("path").notNull(),
});
