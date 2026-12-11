import "server-only";
import { randomUUID } from "node:crypto";

import { Pool, type PoolClient } from "pg";
import { z } from "zod";
import { ENV } from "@/env.server";

const pool = new Pool({
	connectionString: ENV.DATABASE_URL,
	max: 2,
	connectionTimeoutMillis: 4000,
	idleTimeoutMillis: 10000,
});
export const isPrivatePath = (path: string) =>
	path === "private" || path.startsWith("private/");
const privatePath = z.string().regex(/^private\/[a-f0-9]{32}$/);
const name = z.string().trim().min(1).max(56);
const memberIDs = z.array(z.string().min(1).max(200)).max(48);
const channelLimit = 40; // Stays below the Board SDK's 4,000-byte scope header limit.
const membershipWriteLock = 73500271;

export class ChannelAccessError extends Error {
	constructor(
		public status: number,
		message: string,
	) {
		super(message);
	}
}

export type PrivateChannel = {
	path: string;
	name: string;
	private: true;
	canManage: boolean;
};

export async function privateChannelsFor(
	userId: string,
): Promise<PrivateChannel[]> {
	const { rows } = await pool.query<{
		path: string;
		name: string;
		canManage: boolean;
	}>(
		`SELECT c.path, c.name, c.owner_id=$1 AS "canManage"
		FROM family_private_channel_member m
		JOIN family_private_channel c USING(path)
		WHERE m.user_id=$1 ORDER BY c.name, c.path`,
		[userId],
	);
	for (const row of rows) privatePath.parse(row.path);
	return rows.map((row) => ({ ...row, private: true }));
}

export function boardScope(channels: PrivateChannel[], isAgent: boolean) {
	const standard = "read,post,react,label";
	const role = isAgent ? standard : `${standard},manage`;
	const privateGrants = channels.map(
		(c) => `${c.path}=${c.canManage ? role : standard}`,
	);
	return [`*=${role}`, "private=", "private/=", ...privateGrants].join(";");
}

export async function canReadChannel(
	userId: string,
	path: string,
	db: Pick<PoolClient, "query"> = pool,
	lock = false,
) {
	if (!isPrivatePath(path)) return true;
	if (!privatePath.safeParse(path).success) return false;
	const result = await db.query(
		`SELECT 1 FROM family_private_channel_member WHERE path=$1 AND user_id=$2 ${lock ? "FOR KEY SHARE" : ""}`,
		[path, userId],
	);
	return result.rowCount === 1;
}

async function changeMembership<T>(run: (client: PoolClient) => Promise<T>) {
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		await client.query("SET LOCAL lock_timeout='3s'");
		await client.query("SELECT pg_advisory_xact_lock($1)", [
			membershipWriteLock,
		]);
		const result = await run(client);
		await client.query("COMMIT");
		return result;
	} catch (error) {
		await client.query("ROLLBACK").catch(() => {});
		throw error;
	} finally {
		client.release();
	}
}

async function replaceMembers(
	client: PoolClient,
	path: string,
	ownerId: string,
	people: string[],
) {
	const members = [...new Set([ownerId, ...memberIDs.parse(people)])];
	const { rowCount } = await client.query(
		'SELECT id FROM "user" WHERE id=ANY($1::text[]) FOR KEY SHARE',
		[members],
	);
	if (rowCount !== members.length)
		throw new ChannelAccessError(400, "Select existing family members.");
	const full = await client.query(
		`SELECT user_id FROM family_private_channel_member WHERE path<>$1 AND user_id=ANY($2::text[])
		GROUP BY user_id HAVING count(*) >= $3`,
		[path, members, channelLimit],
	);
	if (full.rowCount)
		throw new ChannelAccessError(
			409,
			"A selected member has reached the private channel limit.",
		);
	await client.query(
		"DELETE FROM family_private_channel_member WHERE path=$1 AND NOT (user_id=ANY($2::text[]))",
		[path, members],
	);
	await client.query(
		"INSERT INTO family_private_channel_member(path,user_id) SELECT $1, id FROM unnest($2::text[]) AS m(id) ON CONFLICT DO NOTHING",
		[path, members],
	);
	return members;
}

type SyncNativeGrant = (
	path: string,
	ownerId: string,
	members: string[],
	previous: string[],
) => Promise<void>;

export async function createPrivateChannel(
	ownerId: string,
	label: string,
	members: string[],
	syncGrant: SyncNativeGrant,
) {
	if (
		new URL(ENV.BETTER_AUTH_URL).hostname !== "localhost" &&
		process.env.FAMILY_PRIVATE_CHANNELS_ENABLED !== "true"
	) {
		throw new ChannelAccessError(
			503,
			"Private channels are not enabled on this deployment.",
		);
	}
	const path = `private/${randomUUID().replaceAll("-", "")}`;
	const title = name.parse(label);
	return changeMembership(async (client) => {
		await client.query(
			"INSERT INTO family_private_channel(path,name,owner_id) VALUES($1,$2,$3)",
			[path, title, ownerId],
		);
		const allowed = await replaceMembers(client, path, ownerId, members);
		await syncGrant(path, ownerId, allowed, []);
		return { path, name: title, private: true, canManage: true };
	});
}

export async function channelMembers(ownerId: string, channel: string) {
	const path = privatePath.parse(channel);
	const { rows } = await pool.query<{ userId: string }>(
		`SELECT m.user_id AS "userId" FROM family_private_channel c
		JOIN family_private_channel_member m USING(path)
		WHERE c.path=$1 AND c.owner_id=$2`,
		[path, ownerId],
	);
	if (!rows.length) throw new ChannelAccessError(404, "Channel not found.");
	return { memberIds: rows.map((row) => row.userId) };
}

export async function setChannelMembers(
	ownerId: string,
	channel: string,
	members: string[],
	syncGrant: SyncNativeGrant,
) {
	const path = privatePath.parse(channel);
	return changeMembership(async (client) => {
		const check = await client.query(
			"SELECT 1 FROM family_private_channel WHERE path=$1 AND owner_id=$2 FOR UPDATE",
			[path, ownerId],
		);
		if (!check.rowCount)
			throw new ChannelAccessError(404, "Channel not found.");
		const before = await client.query<{ user_id: string }>(
			"SELECT user_id FROM family_private_channel_member WHERE path=$1",
			[path],
		);
		const memberIds = await replaceMembers(client, path, ownerId, members);
		await syncGrant(
			path,
			ownerId,
			memberIds,
			before.rows.map((row) => row.user_id),
		);
		return { memberIds };
	});
}

export async function registerPrivateAttachment(id: string, path: string) {
	await pool.query(
		"INSERT INTO family_private_attachment(id,path) VALUES($1,$2)",
		[id, privatePath.parse(path)],
	);
}

export async function attachmentChannel(id: string) {
	const result = await pool.query<{ path: string }>(
		"SELECT path FROM family_private_attachment WHERE id=$1",
		[id],
	);
	return result.rows[0]?.path;
}

export async function requireAttachmentsInChannel(
	ids: string[],
	channel: string,
) {
	if (!ids.length) return;
	const { rows } = await pool.query<{ id: string; path: string }>(
		"SELECT id,path FROM family_private_attachment WHERE id=ANY($1::text[])",
		[ids],
	);
	if (
		rows.some((row) => row.path !== channel) ||
		(isPrivatePath(channel) && rows.length !== new Set(ids).size)
	)
		throw new ChannelAccessError(
			404,
			"Upload these files in this channel before attaching them.",
		);
}
