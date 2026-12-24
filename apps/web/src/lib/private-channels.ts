import "server-only";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { z } from "zod";
import { ENV } from "@/env.server";
import { publishMembership } from "./push-publish";

const pool = new Pool({
	connectionString: ENV.DATABASE_URL,
	max: 2,
	connectionTimeoutMillis: 4000,
	idleTimeoutMillis: 10000,
});
export const isPrivatePath = (path: string) =>
	path === "private" || path.startsWith("private/");
export const humanActorId = z
	.string()
	.regex(/^family:member:[A-Za-z0-9_-]{1,200}$/);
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
	directMemberId?: string;
	avatar?: string;
};

export async function privateChannelsFor(
	userId: string,
	db: Pick<PoolClient, "query"> = pool,
): Promise<PrivateChannel[]> {
	const { rows } = await db.query<{
		path: string;
		name: string;
		canManage: boolean;
		peer: string | null;
		avatarVersion: Date | null;
	}>(
		`SELECT c.path, COALESCE(u.name, c.name) AS name,
			c.direct_member_id IS NULL AND c.owner_id=$1 AS "canManage",
			u.id AS peer, CASE WHEN u.image IS NOT NULL THEN u.updated_at END AS "avatarVersion"
		FROM family_private_channel_member m
		JOIN family_private_channel c USING(path)
		LEFT JOIN "user" u ON c.direct_member_id IS NOT NULL
			AND u.id = CASE WHEN c.owner_id=$1 THEN c.direct_member_id ELSE c.owner_id END
		WHERE m.user_id=$1 ORDER BY name, c.path`,
		[userId],
	);
	return rows.map(({ path, name, canManage, peer, avatarVersion }) => ({
		path: privatePath.parse(path),
		name,
		canManage,
		private: true,
		...(peer && { directMemberId: `family:member:${peer}` }),
		...(peer &&
			avatarVersion && {
				avatar: `/api/family/members/${peer}/avatar?v=${avatarVersion.getTime()}`,
			}),
	}));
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

async function validateMembers(
	client: PoolClient,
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
	return members;
}

async function replaceMembers(
	client: PoolClient,
	path: string,
	members: string[],
) {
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
}

type SyncNativeGrant = (
	path: string,
	ownerId: string,
	members: string[],
	previous: string[],
) => Promise<void>;

function requirePrivateCreation() {
	if (
		new URL(ENV.BETTER_AUTH_URL).hostname !== "localhost" &&
		process.env.FAMILY_PRIVATE_CHANNELS_ENABLED !== "true"
	) {
		throw new ChannelAccessError(
			503,
			"Private channels are not enabled on this deployment.",
		);
	}
}

async function insertChannel(
	client: PoolClient,
	ownerId: string,
	title: string,
	people: string[],
	syncGrant: SyncNativeGrant,
	directMemberId: string | null = null,
) {
	requirePrivateCreation();
	const path = `private/${randomUUID().replaceAll("-", "")}`;
	const members = await validateMembers(client, ownerId, people);
	await client.query(
		"INSERT INTO family_private_channel(path,name,owner_id,direct_member_id) VALUES($1,$2,$3,$4)",
		[path, title, ownerId, directMemberId],
	);
	await replaceMembers(client, path, members);
	await syncGrant(path, ownerId, members, []);
	return path;
}

export async function createPrivateChannel(
	ownerId: string,
	label: string,
	members: string[],
	syncGrant: SyncNativeGrant,
) {
	const title = name.parse(label);
	const result = await changeMembership(async (client) => {
		const path = await insertChannel(
			client,
			ownerId,
			title,
			members,
			syncGrant,
		);
		return { path, name: title, private: true as const, canManage: true };
	});
	await publishMembership([ownerId, ...members]);
	return result;
}

export async function openDirectMessage(
	userId: string,
	memberId: string,
	syncGrant: SyncNativeGrant,
) {
	const peer = humanActorId.parse(memberId).slice("family:member:".length);
	if (peer === userId)
		throw new ChannelAccessError(400, "Choose another family member.");
	// Serialize both directions with ordinary membership changes and limit checks.
	let created = false;
	const result = await changeMembership(async (client) => {
		const existing = (await privateChannelsFor(userId, client)).find(
			(c) => c.directMemberId === memberId,
		);
		if (existing) return existing;
		created = true;
		const [first, second] = userId < peer ? [userId, peer] : [peer, userId];
		const path = await insertChannel(
			client,
			first,
			"Direct message",
			[second],
			syncGrant,
			second,
		);
		const channel = (await privateChannelsFor(userId, client)).find(
			(c) => c.path === path,
		);
		if (!channel) throw new ChannelAccessError(404, "Conversation not found.");
		return channel;
	});
	if (created) await publishMembership([userId, peer]);
	return result;
}

export async function channelMembers(ownerId: string, channel: string) {
	const path = privatePath.parse(channel);
	const { rows } = await pool.query<{ userId: string }>(
		`SELECT m.user_id AS "userId" FROM family_private_channel c
		JOIN family_private_channel_member m USING(path)
		WHERE c.path=$1 AND c.owner_id=$2 AND c.direct_member_id IS NULL`,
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
	const affected: string[] = [];
	const result = await changeMembership(async (client) => {
		const check = await client.query(
			"SELECT 1 FROM family_private_channel WHERE path=$1 AND owner_id=$2 AND direct_member_id IS NULL FOR UPDATE",
			[path, ownerId],
		);
		if (!check.rowCount)
			throw new ChannelAccessError(404, "Channel not found.");
		const before = await client.query<{ user_id: string }>(
			"SELECT user_id FROM family_private_channel_member WHERE path=$1",
			[path],
		);
		const memberIds = await validateMembers(client, ownerId, members);
		await replaceMembers(client, path, memberIds);
		await syncGrant(
			path,
			ownerId,
			memberIds,
			before.rows.map((row) => row.user_id),
		);
		affected.push(...memberIds, ...before.rows.map((row) => row.user_id));
		return { memberIds };
	});
	await publishMembership(affected);
	return result;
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
