import "server-only";
import type { BoardEventView } from "@vercel/board";
import { sql } from "drizzle-orm";
import { ENV } from "@/env.server";
import { db } from "@/services";
import { publish, pushURL, topicFor } from "./push";

export async function notifyMembers(ids: string[]) {
	const url = pushURL();
	if (!url) return;
	await publish(
		url,
		ids.map((id) => topicFor(ENV.BETTER_AUTH_SECRET, id)),
	);
}

export async function notifyEvent(event: BoardEventView) {
	if (!pushURL()) return;
	const path =
		event.message?.channel ??
		("channel" in event.payload ? event.payload.channel : undefined);
	if (typeof path !== "string") return;
	const recipients = await db.execute<{ id: string }>(
		path === "private" || path.startsWith("private/")
			? sql`SELECT user_id AS id FROM family_private_channel_member WHERE path=${path}`
			: sql`SELECT id FROM "user"`,
	);
	await notifyMembers(recipients.rows.map((row) => row.id));
}

// The membership transaction has already committed. Never report a failed
// mutation (and risk duplicate creation) just because a notification failed.
export async function publishMembership(ids: string[]) {
	if (!pushURL()) return;
	try {
		await notifyMembers(ids);
	} catch {
		try {
			const { send } = await import("@vercel/queue");
			await send(
				"family-board-membership",
				{ ids },
				{ retentionSeconds: 3600 },
			);
		} catch {
			console.error("Membership wake failed to enqueue");
		}
	}
}
