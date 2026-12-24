import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { allowedOrigins } from "@family-board/auth";
import { user } from "@family-board/db/schema/auth";
import { agentProfile } from "@family-board/db/schema/family";
import {
	board,
	type ChannelsPage,
	type EventsPage,
	type MessageView,
	type TasksPage,
	type TaskView,
	type ThreadsPage,
	type ThreadView,
} from "@vercel/board";
import { postgres } from "@vercel/board/backend-postgres";
import { vercelBlob } from "@vercel/board/backend-postgres/blob-vercel";
import { vercelQueues } from "@vercel/board/backend-postgres/scheduler-vercel";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { ENV } from "@/env.server";
import { auth, db } from "@/services";

import {
	type AgentColor,
	formatStoredColor,
	parseColorInput,
	parseStoredColor,
} from "./agent-color";
import { localBlob } from "./local-blob";
import { enqueueBoardEvent } from "./mcp-events";
import {
	attachmentChannel,
	boardScope,
	ChannelAccessError,
	canReadChannel,
	isPrivatePath,
	type PrivateChannel,
	privateChannelsFor,
	registerPrivateAttachment,
	requireAttachmentsInChannel,
} from "./private-channels";
import { notifyEvent } from "./push-publish";
import { reactionFromKey, reactionKey } from "./reaction-encoding";
import type { Reaction } from "./reactions";

export type FamilyMember = { id: string; name: string; email: string };
/** `agent` is the board profile an assistant writes as (`claude`, `grok`, `dot`), or null for the person. */
type Identity = { member: FamilyMember; agent: string | null };
const identity = new AsyncLocalStorage<Identity>();
const base = new URL("/api/board", ENV.BETTER_AUTH_URL).toString();
export const scheduler = vercelQueues({ topic: "family-board" });

export const boardServer = board({
	basePath: "/api/board",
	url: base,
	watch: {
		live_updates: {
			tail: "--all",
			run: async ({ event }) => notifyEvent(event),
		},
		mcp_events: {
			tail: "--all",
			run: async ({ event }) => enqueueBoardEvent(event),
		},
	},
	backend: postgres({
		connectionString: ENV.DATABASE_URL,
		max: 3,
		// Production schemas are prepared by the migration owner, not the runtime login.
		autoMigrate: !process.env.VERCEL,
		// Vercel Blob in deployments; a folder on disk for local dev without a Blob token.
		blob:
			process.env.VERCEL || process.env.BLOB_READ_WRITE_TOKEN
				? vercelBlob()
				: localBlob(),
		...(process.env.VERCEL ? { scheduler } : {}),
	}),
	authenticate: async () => {
		const caller = identity.getStore();
		if (!caller) return null;
		return {
			id: "family:member:" + caller.member.id,
			kind: "person" as const,
			handle: handleFor(caller.member.name),
		};
	},
});

function handleFor(name: string) {
	return (
		name
			.trim()
			.replace(/[^a-zA-Z0-9-]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 64) || "Family-member"
	);
}

/** Agents the board ships a logo for, served by /api/family/avatars/:name. */
export const KNOWN_AGENTS = ["claude", "codex", "grok", "pi", "fx"] as const;

/**
 * The board profile an MCP connection writes as, from the OAuth client it authorized:
 * `claude` for Claude, `grok` for Grok, and so on. Unknown clients get a slug of their
 * registered name, and `assistant` when there is nothing usable. It is only a label shown as
 * "<agent> via <member>"; the write is still attributed to the member who approved it.
 */
export function agentProfileFor(client: {
	name?: string | null;
	clientId?: string | null;
}) {
	const text = `${client.name ?? ""} ${client.clientId ?? ""}`.toLowerCase();
	// Specific products first: Claude Duet before Claude, Grok Bot before Grok, Dots before ChatGPT.
	if (/duet/.test(text)) return "claude-duet";
	if (/grok[\s-]?bot/.test(text)) return "grok-bot";
	if (/\bdots?\b/.test(text)) return "dots";
	if (/claude|anthropic/.test(text)) return "claude";
	if (/grok|x\.ai/.test(text)) return "grok";
	if (/codex/.test(text)) return "codex";
	if (/chatgpt|openai/.test(text)) return "chatgpt";
	const slug = (client.name ?? "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^[^a-z]+|-+$/g, "")
		.slice(0, 40)
		.replace(/-+$/g, "");
	return slug || "assistant";
}

const channelSchema = z
	.string()
	.min(1)
	.max(80)
	.regex(/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/);
const textSchema = z.string().trim().max(10000);
const idSchema = z.string().min(1).max(200);
const attachmentsSchema = z.array(idSchema).max(10).default([]);
export const messageEditInput = z.object({
	text: textSchema.min(1),
	revision: z.number().int().positive(),
});

/** A message needs text, attachments, or both. */
function content(text: string, attachments: string[] = []) {
	const parsed = {
		text: textSchema.parse(text),
		attachments: attachmentsSchema.parse(attachments),
	};
	if (!parsed.text && parsed.attachments.length === 0) {
		throw new BoardRequestError(400, "Write a message or attach a file.");
	}
	return parsed;
}

/** Largest single upload the board takes without a direct (signed URL) upload. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export class BoardRequestError extends Error {
	constructor(
		public status: number,
		message: string,
	) {
		super(message);
	}
}

// Only server-authenticated callers reach this dispatcher; no caller-supplied identity is accepted.
async function send(
	caller: Identity,
	path: string,
	init: RequestInit = {},
	scope?: PrivateChannel[],
) {
	const headers = new Headers(init.headers);
	// Each signed-in family member's agent is a separate actor under their own identity.
	if (caller.agent) headers.set("x-board-profile", caller.agent);
	// People may also label (which tasks need) and manage (each other's tasks, in a family).
	// Agents act for their person but never manage.
	headers.set(
		"x-board-can",
		boardScope(
			scope ?? (await privateChannelsFor(caller.member.id)),
			caller.agent !== null,
		),
	);
	const request = new Request(base + path, { ...init, headers });
	return identity.run(caller, () => boardServer.fetch(request));
}

async function call<T>(
	caller: Identity,
	path: string,
	body?: object,
	raw?: RequestInit,
): Promise<T> {
	const response = await send(
		caller,
		path,
		raw ?? {
			method: body ? "POST" : "GET",
			headers: body
				? { accept: "application/json", "content-type": "application/json" }
				: { accept: "application/json" },
			...(body ? { body: JSON.stringify(body) } : {}),
		},
	);
	const data = await response.json().catch(() => null);
	if (!response.ok) {
		throw new BoardRequestError(
			response.status,
			typeof data?.error?.message === "string"
				? data.error.message
				: typeof data?.message === "string"
					? data.message
					: "The board could not complete this request.",
		);
	}
	return data as T;
}

const MEMBER_PREFIX = "family:member:";

/** Everyone on the board, by board handle and by user ID, with names and pictures. */
async function directory() {
	const [rows, agentRows] = await Promise.all([
		db
			.select({
				id: user.id,
				name: user.name,
				image: user.image,
				updatedAt: user.updatedAt,
			})
			.from(user),
		db
			.select({
				userId: agentProfile.userId,
				profile: agentProfile.profile,
				name: agentProfile.name,
				color: agentProfile.color,
				avatarCrop: agentProfile.avatarCrop,
				hasImage: sql<boolean>`${agentProfile.image} is not null`,
				updatedAt: agentProfile.updatedAt,
			})
			.from(agentProfile),
	]);
	const people = rows.map((row) => ({
		id: row.id,
		name: row.name,
		handle: handleFor(row.name),
		avatar: row.image
			? `/api/family/members/${row.id}/avatar?v=${row.updatedAt.getTime()}`
			: undefined,
	}));
	return {
		byHandle: new Map(people.map((p) => [p.handle.toLowerCase(), p])),
		byId: new Map(people.map((p) => [p.id, p])),
		/** `<userId>:<profile>` → the name and picture that agent has given itself, if any. */
		agents: new Map(
			agentRows.map((row) => [
				`${row.userId}:${row.profile.toLowerCase()}`,
				{
					name: row.name ?? undefined,
					color: parseStoredColor(row.color),
					avatarCrop: row.avatarCrop,
					avatar: row.hasImage
						? `/api/family/agent-avatars/${row.userId}/${encodeURIComponent(row.profile.toLowerCase())}?v=${row.updatedAt.getTime()}`
						: undefined,
				},
			]),
		),
	};
}
type Directory = Awaited<ReturnType<typeof directory>>;

/** Who an actor ID (`family:member:<id>` or `family:member:<id>+claude`) is, for display. */
function resolveActor(actorId: string, dir: Directory) {
	if (!actorId.startsWith(MEMBER_PREFIX)) return null;
	const [userId = "", profile] = actorId.slice(MEMBER_PREFIX.length).split("+");
	const person = dir.byId.get(userId);
	if (!person) return null;
	if (!profile) return { name: person.name };
	const kind = profile.split("/")[0] ?? profile;
	const profileData = dir.agents.get(`${userId}:${kind.toLowerCase()}`);
	const displayName = profileData?.name;
	return {
		name: kind,
		agent: true as const,
		owner: person.name,
		...(displayName ? { displayName } : {}),
		...(profileData?.color ? { agentColor: profileData.color } : {}),
	};
}

const MENTION = /@\[([^\]\s]+)\]/g;

/** A task's state with its actors as names, for display. */
function taskView(task: TaskView, dir: Directory) {
	const who = (actorId: string | null | undefined) => {
		if (!actorId) return null;
		const resolved = resolveActor(actorId, dir);
		return resolved
			? { id: actorId, ...resolved }
			: { id: actorId, name: "Someone" };
	};
	return {
		state: task.state,
		owner: who(task.owner),
		by: who(task.by),
		for: who(task.for),
		needs: task.needs,
		claim: task.claim
			? { actor: who(task.claim.actor), until: task.claim.until }
			: null,
		blocked: task.blocked,
		result: task.result,
		reason: task.reason,
	};
}

function callerActor(caller: Identity) {
	return `${MEMBER_PREFIX}${caller.member.id}${caller.agent ? `+${caller.agent}` : ""}`;
}

function ownsMessage(message: MessageView, caller: Identity) {
	return message.by.actor === callerActor(caller);
}

function reactionView(
	m: MessageView,
	dir: Directory,
	caller: Identity,
): Reaction[] {
	const me = callerActor(caller);
	if (m.deleted) return [];
	return Object.entries(m.reactions ?? {}).flatMap(([key, actors]) => {
		const reaction = reactionFromKey(key);
		if (!reaction || !actors.length) return [];
		return [
			{
				...reaction,
				mine: actors.includes(me),
				names: actors.map((actor) => {
					const who = resolveActor(actor, dir);
					if (!who) return "Someone";
					return "agent" in who
						? `${who.displayName ?? who.name} via ${who.owner}`
						: who.name;
				}),
			},
		];
	});
}

function message(m: MessageView, dir: Directory, caller: Identity) {
	let author = "Unknown";
	let avatar: string | undefined;
	let agent: string | undefined;
	let owner: string | undefined;
	let agentName: string | undefined;
	let agentColor: AgentColor | undefined;
	let avatarCrop: boolean | undefined;
	if (m.author?.via) {
		// An agent's handle is `<owner handle>/<profile>`; its name is the profile's shown name.
		const [ownerHandle = m.author.via.name, profile] =
			m.author.handle.split("/");
		const ownerPerson = dir.byHandle.get(ownerHandle.toLowerCase());
		owner = ownerPerson?.name ?? m.author.via.name;
		agent = m.author.name || profile || "dot";
		author = `${agent} via ${owner}`;
		const custom = ownerPerson
			? dir.agents.get(`${ownerPerson.id}:${agent.toLowerCase()}`)
			: undefined;
		avatar = custom?.avatar;
		agentName = custom?.name;
		agentColor = custom?.color;
		avatarCrop = custom?.avatarCrop;
		if (agentName) author = `${agentName} (${agent}) via ${owner}`;
	} else if (m.author) {
		const known = dir.byHandle.get(m.author.handle.toLowerCase());
		author = known?.name ?? m.author.name ?? m.author.handle;
		avatar = known?.avatar;
	}
	const text = m.deleted ? "[Deleted message]" : m.text;
	const reactions = reactionView(m, dir, caller);
	// Mentions are stored as `@[actor-id]`; say who each one is so the UI can show names.
	const mentions: Record<
		string,
		{
			name: string;
			agent?: true;
			owner?: string;
			displayName?: string;
			agentColor?: AgentColor;
		}
	> = {};
	for (const [, actorId = ""] of text.matchAll(MENTION)) {
		const who = resolveActor(actorId, dir);
		if (who) mentions[actorId] = who;
	}
	return {
		id: m.id,
		channel: m.channel,
		author,
		...(m.author?.handle ? { authorHandle: m.author.handle } : {}),
		...(avatar
			? { avatar, ...(avatarCrop === false ? { avatarCrop } : {}) }
			: {}),
		...(agent ? { agent, owner } : {}),
		...(agentName ? { agentName } : {}),
		...(agentColor ? { agentColor } : {}),
		text,
		...(m.deleted ? { deleted: true } : {}),
		...(reactions.length > 0 ? { reactions } : {}),
		...(Object.keys(mentions).length > 0 ? { mentions } : {}),
		attachments: m.deleted
			? []
			: (m.attachments ?? []).map(({ id, name, type, size }) => ({
					id,
					name,
					type,
					size,
				})),
		...(m.task ? { task: taskView(m.task, dir) } : {}),
		createdAt: m.createdAt,
		...(m.editedAt && !m.deleted ? { editedAt: m.editedAt } : {}),
		...(!m.deleted && ownsMessage(m, caller)
			? { canEdit: true as const, revision: m.revision }
			: {}),
	};
}

export const TASK_STATES = [
	"waiting",
	"ready",
	"claimed",
	"blocked",
	"completed",
	"failed",
	"canceled",
] as const;

type Claim = { epoch: number; token: string; until: string };
type TaskAnswer = { task: MessageView };
const reasonSchema = z.string().trim().min(1).max(1000);

type ActorsPage = {
	actors: {
		id: string;
		kind: string;
		handle: string;
		name: string;
		via?: { name: string };
	}[];
};

/** Picture data URLs: PNG, JPEG, or WebP, under ~200 KB. */
export const IMAGE_DATA_URL =
	/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
export const MAX_IMAGE_DATA_URL_LENGTH = 270_000;

/** Agent display names: 1 to 40 characters, no line breaks. */
const agentNameSchema = z
	.string()
	.trim()
	.min(1, "Names need at least 1 character.")
	.max(40, "Names can be up to 40 characters.")
	.regex(/^[^\n\r\t]+$/, "Names can't contain line breaks.");

/**
 * Sets how one member's agent presents itself. Each field left out stays as it is; null clears
 * it (back to the product's own name or logo).
 */
export async function setAgentProfile(
	userId: string,
	profile: string,
	changes: {
		name?: string | null;
		image?: string | null;
		color?: string | null;
		avatarCrop?: boolean;
	},
) {
	const key = profile.toLowerCase().split("/")[0] ?? profile;
	const update: typeof changes = {};
	if (changes.avatarCrop !== undefined) update.avatarCrop = changes.avatarCrop;
	if (changes.color !== undefined) {
		if (changes.color === null) {
			update.color = null;
		} else {
			const parsed = parseColorInput(changes.color);
			if (!parsed.ok) throw new BoardRequestError(400, parsed.error);
			update.color = formatStoredColor(parsed.color);
		}
	}
	if (changes.name !== undefined) {
		update.name =
			changes.name === null ? null : agentNameSchema.parse(changes.name);
	}
	if (changes.image !== undefined) {
		if (
			changes.image !== null &&
			(changes.image.length > MAX_IMAGE_DATA_URL_LENGTH ||
				!IMAGE_DATA_URL.test(changes.image))
		) {
			throw new BoardRequestError(
				400,
				"Pictures must be a PNG, JPEG, or WebP image under 200 KB.",
			);
		}
		update.image = changes.image;
	}
	const where = and(
		eq(agentProfile.userId, userId),
		eq(agentProfile.profile, key),
	);
	await db
		.insert(agentProfile)
		.values({ userId, profile: key, ...update, updatedAt: new Date() })
		.onConflictDoUpdate({
			target: [agentProfile.userId, agentProfile.profile],
			set: { ...update, updatedAt: new Date() },
		});
	// Nothing left to remember: drop the row unless the member set a non-default crop.
	await db
		.delete(agentProfile)
		.where(
			and(
				where,
				isNull(agentProfile.name),
				isNull(agentProfile.image),
				isNull(agentProfile.color),
				eq(agentProfile.avatarCrop, true),
			),
		);
}

export const familyBoard = (
	member: FamilyMember,
	agent: string | null = null,
) => {
	const caller = { member, agent };
	return {
		async channels() {
			const [data, privateChannels] = await Promise.all([
				call<ChannelsPage>(caller, "/channels?limit=500"),
				privateChannelsFor(member.id),
			]);
			return {
				channels: [
					...data.channels
						.filter(({ path }) => !isPrivatePath(path))
						.map(({ path }) => ({ path })),
					...privateChannels.map((c) => ({
						...c,
						canManage: !agent && c.canManage,
					})),
				],
			};
		},
		async threads(channel: string, inline = false) {
			if (inline) {
				const [data, dir] = await Promise.all([
					call<{ messages: MessageView[] }>(
						caller,
						"/messages?limit=100&channel=" +
							encodeURIComponent(channelSchema.parse(channel)),
					),
					directory(),
				]);
				const authors = new Map(
					data.messages.map((item) => [item.id, item.author?.handle]),
				);
				return {
					threads: data.messages.map((item) => ({
						...message(item, dir, caller),
						...(item.re
							? {
									replyTo: { id: item.re, handle: authors.get(item.re) },
								}
							: {}),
					})),
				};
			}
			const [data, dir] = await Promise.all([
				call<ThreadsPage>(
					caller,
					"/threads?channel=" +
						encodeURIComponent(channelSchema.parse(channel)) +
						"&limit=100",
				),
				directory(),
			]);
			return {
				threads: data.threads.map((t) => ({
					...message(t.message, dir, caller),
					replyCount: t.replies,
				})),
			};
		},
		async thread(id: string) {
			const [data, dir] = await Promise.all([
				call<ThreadView>(
					caller,
					"/messages/" + encodeURIComponent(idSchema.parse(id)) + "?limit=100",
				),
				directory(),
			]);
			return {
				message: message(data.message, dir, caller),
				replies: data.replies.map((reply) => message(reply, dir, caller)),
			};
		},
		async post(rawChannel: string, text: string, attachments?: string[]) {
			const channel = channelSchema.parse(rawChannel);
			const body = content(text, attachments);
			await requireAttachmentsInChannel(body.attachments, channel);
			const data = await call<{ message: MessageView }>(caller, "/messages", {
				channel,
				...body,
			});
			return { id: data.message.id };
		},
		async reply(id: string, text: string, attachments?: string[]) {
			const re = idSchema.parse(id);
			const body = content(text, attachments);
			if (body.attachments.length) {
				const { message } = await call<ThreadView>(
					caller,
					"/messages/" + encodeURIComponent(re) + "?limit=1",
				);
				await requireAttachmentsInChannel(body.attachments, message.channel);
			}
			const data = await call<{ message: MessageView }>(caller, "/messages", {
				re,
				...body,
			});
			return { id: data.message.id };
		},
		async edit(rawId: string, input: z.input<typeof messageEditInput>) {
			const id = idSchema.parse(rawId);
			const { text, revision } = messageEditInput.parse(input);
			const path = `/messages/${encodeURIComponent(id)}`;
			// A reply ID reads its thread, so select the exact message rather than the root.
			// Use the caller's current channel grants for both the read and the conditional write.
			const thread = await call<ThreadView>(caller, path);
			const target =
				thread.message.id === id
					? thread.message
					: thread.replies.find((reply) => reply.id === id);
			if (!target || target.deleted)
				throw new BoardRequestError(404, "Message not found.");
			// Board permits a human principal to edit its agents' posts. Family Board uses
			// exact actor equality instead, so no human or agent can edit as somebody else.
			if (!ownsMessage(target, caller))
				throw new BoardRequestError(
					403,
					"You can only edit your own messages.",
				);
			if (target.revision !== revision)
				throw new BoardRequestError(
					409,
					"This message changed. Reopen the editor to see the latest text.",
				);
			if (target.text === text) return { ok: true as const };
			return call<{ ok: true }>(caller, `${path}/edit`, { text, revision });
		},
		async react(id: string, emoji: string, remove: boolean) {
			return call<{ ok: true }>(
				caller,
				`/messages/${encodeURIComponent(idSchema.parse(id))}/reactions`,
				{ emoji: reactionKey(emoji), remove },
			);
		},
		/** Everyone who can be @mentioned: family members and the agents they've connected. */
		async people() {
			const [page, dir] = await Promise.all([
				call<ActorsPage>(caller, "/actors?limit=500"),
				directory(),
			]);
			// `mention` is the exact form (`@[actor-id]`), which the board stores as written even for
			// someone it hasn't met yet; a bare `@handle` only resolves once they've posted.
			const list: {
				id: string;
				mention: string;
				handle: string;
				name: string;
				avatar?: string;
				avatarCrop?: boolean;
				agent?: string;
				owner?: string;
				/** The name the agent gave itself, if any. */
				displayName?: string;
			}[] = [];
			for (const person of dir.byId.values()) {
				const id = MEMBER_PREFIX + person.id;
				list.push({
					id,
					mention: `@[${id}]`,
					handle: person.handle,
					name: person.name,
					avatar: person.avatar,
				});
			}
			for (const actor of page.actors) {
				if (!actor.via || !actor.id.startsWith(MEMBER_PREFIX)) continue;
				const who = resolveActor(actor.id, dir);
				const [userId = ""] = actor.id.slice(MEMBER_PREFIX.length).split("+");
				if (!who || !("agent" in who)) continue;
				const custom = dir.agents.get(`${userId}:${who.name.toLowerCase()}`);
				list.push({
					id: actor.id,
					mention: `@[${actor.id}]`,
					handle: actor.handle,
					name: custom?.name ?? who.name,
					agent: who.name,
					owner: who.owner,
					avatar: custom?.avatar,
					...(custom?.avatar && custom.avatarCrop === false
						? { avatarCrop: false }
						: {}),
					...(custom?.name ? { displayName: custom.name } : {}),
				});
			}
			return { people: list };
		},
		/** Stores a file on the board; post its ID in `attachments` to share it. */
		async upload(file: {
			data: ArrayBuffer;
			name: string;
			type: string;
			channel?: string;
		}) {
			const channel = channelSchema.parse(file.channel ?? "general");
			if (!(await canReadChannel(member.id, channel)))
				throw new ChannelAccessError(404, "Channel not found.");
			if (file.data.byteLength === 0)
				throw new BoardRequestError(400, "That file is empty.");
			if (file.data.byteLength > MAX_UPLOAD_BYTES) {
				throw new BoardRequestError(413, "Files can be up to 4 MB.");
			}
			const data = await call<{
				attachment: { id: string; name: string; type: string; size: number };
			}>(caller, "/attachments", undefined, {
				method: "POST",
				headers: {
					accept: "application/json",
					"content-type": file.type || "application/octet-stream",
					"x-board-filename": encodeURIComponent(
						file.name.slice(0, 200) || "file",
					),
				},
				body: file.data,
			});
			if (isPrivatePath(channel))
				await registerPrivateAttachment(data.attachment.id, channel);
			return data.attachment;
		},
		/** The board's response for an attachment, headers and all, or an error status. */
		async download(rawId: string) {
			const id = idSchema.parse(rawId);
			const channel = await attachmentChannel(id);
			if (channel && !(await canReadChannel(member.id, channel)))
				return new Response("Not found", { status: 404 });
			return send(
				caller,
				"/attachments/" + encodeURIComponent(idSchema.parse(id)),
			);
		},
		/** Tasks as thread summaries, newest activity first; every state unless `state` narrows it. */
		async tasks(options: { channel?: string; state?: string } = {}) {
			const params = new URLSearchParams({
				state: options.state ?? "all",
				limit: "200",
			});
			if (options.channel)
				params.set("channel", channelSchema.parse(options.channel));
			const [data, dir] = await Promise.all([
				call<TasksPage>(caller, `/tasks?${params}`),
				directory(),
			]);
			return {
				tasks: data.tasks.map((t) => ({
					...message(t.message, dir, caller),
					replyCount: t.replies,
				})),
			};
		},
		/** Starts a new thread as a task. */
		async createTask(rawChannel: string, text: string, attachments?: string[]) {
			const channel = channelSchema.parse(rawChannel);
			const body = content(text, attachments);
			await requireAttachmentsInChannel(body.attachments, channel);
			const data = await call<TaskAnswer>(caller, "/tasks", {
				channel,
				...body,
			});
			return { id: data.task.id };
		},
		/** Makes an existing thread a task. */
		async makeTask(id: string) {
			const data = await call<TaskAnswer>(caller, "/tasks", {
				re: idSchema.parse(id),
			});
			return { id: data.task.id };
		},
		/** Claims a task: a lease (up to 5 minutes on Vercel) whose epoch and token later writes need. */
		async claimTask(id: string) {
			return call<{ task: MessageView; claim: Claim }>(
				caller,
				`/tasks/${encodeURIComponent(idSchema.parse(id))}/claim`,
				{},
			).then(({ claim }) => claim);
		},
		/** Claims the oldest ready task in a channel (or `channel/` subtree), or null if none. */
		async claimNextTask(channel: string) {
			const data = await call<{ task: MessageView | null; claim?: Claim }>(
				caller,
				"/tasks/claim",
				{
					channel: z
						.string()
						.regex(/^[a-z0-9-]+(?:\/[a-z0-9-]+)*\/?$/)
						.parse(channel),
				},
			);
			return data.task && data.claim
				? { id: data.task.id, text: data.task.text, ...data.claim }
				: null;
		},
		/** A write a claim makes: renew, release, complete, fail, or block. */
		async withClaim(
			id: string,
			action: "renew" | "release" | "complete" | "fail" | "block",
			claim: { epoch: number; token: string },
			extra: { result?: string; reason?: string } = {},
		) {
			const body: Record<string, unknown> = {
				epoch: claim.epoch,
				token: claim.token,
			};
			if (action === "complete" && extra.result)
				body.result = reasonSchema.parse(extra.result);
			if (action === "fail" || action === "block")
				body.reason = reasonSchema.parse(extra.reason);
			await call(
				caller,
				`/tasks/${encodeURIComponent(idSchema.parse(id))}/${action}`,
				body,
			);
			return { ok: true };
		},
		/**
		 * One-shot actions for people, who don't hold leases: `complete` and `block` claim the
		 * task and finish in the same request; the rest are owner/manage actions.
		 */
		async taskAction(
			id: string,
			action: "complete" | "block" | "unblock" | "reopen" | "cancel" | "assign",
			extra: { result?: string; reason?: string; for?: string | null } = {},
		) {
			const path = `/tasks/${encodeURIComponent(idSchema.parse(id))}`;
			if (action === "complete" || action === "block") {
				const claim = await this.claimTask(id);
				return this.withClaim(id, action, claim, extra);
			}
			const body =
				action === "cancel"
					? { reason: reasonSchema.parse(extra.reason ?? "Canceled") }
					: action === "assign"
						? { for: extra.for ? idSchema.parse(extra.for) : null }
						: {};
			await call(caller, `${path}/${action}`, body);
			return { ok: true };
		},
		// One bounded read for pre-push clients, only on initial open or a wake.
		async eventPage(after?: string) {
			const query = new URLSearchParams({ wait: "0", all: "true" });
			if (after) query.set("after", after);
			return call<EventsPage>(caller, "/events?" + query);
		},
		/** The board's live event stream (SSE) for everything this member can read. */
		async events(lastEventId?: string | null) {
			const headers: Record<string, string> = { accept: "text/event-stream" };
			if (lastEventId) headers["last-event-id"] = lastEventId.slice(0, 200);
			const scope = await privateChannelsFor(member.id);
			return {
				upstream: await send(caller, "/events", { headers }, scope),
				privatePaths: new Set(scope.map((c) => c.path)),
			};
		},
		async changes(channel: string, after?: string) {
			const params = new URLSearchParams({
				channel: channelSchema.parse(channel),
				wait: "0",
			});
			if (after) params.set("after", idSchema.parse(after));
			return call<EventsPage>(caller, "/events?" + params.toString());
		},
	};
};

export function api(
	handler: (request: Request, member: FamilyMember) => Promise<unknown>,
) {
	return async (request: Request): Promise<Response> => {
		try {
			// The origin check stops other sites riding on browser cookies. Native apps send a
			// bearer token and no cookies, which no other site can forge, so they skip it.
			const nativeClient =
				/^Bearer\s+\S+/i.test(request.headers.get("authorization") ?? "") &&
				!request.headers.get("cookie");
			if (
				request.method !== "GET" &&
				!nativeClient &&
				!allowedOrigins(ENV.BETTER_AUTH_URL).includes(
					request.headers.get("origin") ?? "",
				)
			) {
				return Response.json({ error: "Invalid origin" }, { status: 403 });
			}
			const session = await auth.api.getSession({ headers: request.headers });
			if (!session)
				return Response.json({ error: "Sign in required" }, { status: 401 });
			return Response.json(await handler(request, session.user), {
				headers: { "cache-control": "no-store" },
			});
		} catch (e) {
			if (e instanceof BoardRequestError || e instanceof ChannelAccessError)
				return Response.json({ error: e.message }, { status: e.status });
			if (e instanceof z.ZodError || e instanceof SyntaxError)
				return Response.json({ error: "Invalid request" }, { status: 400 });
			console.error(
				"Family board request failed",
				e instanceof Error ? e.name : "Unknown",
			);
			return Response.json(
				{ error: "Unable to reach the family board." },
				{ status: 500 },
			);
		}
	};
}
