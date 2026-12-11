import { pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

import { user } from "./auth";

/**
 * How one member's agent (`claude`, `dots`, ...) presents itself: a display name and a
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
		image: text("image"),
		updatedAt: timestamp("updated_at").defaultNow().notNull(),
	},
	(table) => [primaryKey({ columns: [table.userId, table.profile] })],
);
