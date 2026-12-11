import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { type AuthInfo, ProtocolError } from "@modelcontextprotocol/server";
import type { BoardEventView } from "@vercel/board";
import { send } from "@vercel/queue";
import {
	type ExperimentalMcpEventDefinition,
	type ExperimentalMcpSubscriptionStore,
	type ExperimentalMcpWebhookDelivery,
	experimental_validateMcpEventDelivery,
} from "mcp-handler";
import { Pool, type PoolClient } from "pg";
import { z } from "zod";
import { ENV } from "@/env.server";
import {
	callbackTarget,
	decrypt,
	encrypt,
	equalString,
	sendWebhook,
	signedBody,
} from "./event-webhook";

import { canReadChannel } from "./private-channels";
import { reactionFromKey } from "./reaction-encoding";

const postedName = "messageboard.message.posted";
const reactionName = "messageboard.reaction.changed";
export const eventTopic = "family-board-mcp-events";
const secretKey = () => ENV.BETTER_AUTH_SECRET;
const pool = new Pool({
	connectionString: ENV.DATABASE_URL,
	max: 2,
	connectionTimeoutMillis: 4000,
	idleTimeoutMillis: 10_000,
});
const userLimit = 8;
const globalLimit = 64;
const channel = z
	.string()
	.max(80)
	.regex(/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/);
const postedFilters = z.strictObject({ channel: channel.optional() });
const reactionFilters = z.strictObject({
	message_id: z
		.string()
		.min(1)
		.max(200)
		.describe("Exact ID of the message or reply to watch."),
});
const id = z.string().min(1).max(250);
const messagePayload = z.strictObject({
	board_name: z.literal("Family Board"),
	channel_id: channel,
	message_id: id,
	thread_id: id,
	actor_id: id,
});

const reactionPayload = messagePayload.extend({
	action: z.enum(["added", "removed"]),
	emoji: z.string().min(1).max(64),
});

const principalSchema = z.tuple([z.string().min(1), z.string().min(1)]);
export function principalFromAuth(authInfo: AuthInfo) {
	// extra.memberId is assigned only by the verified Better Auth route, never by request arguments.
	return JSON.stringify(
		principalSchema.parse([authInfo.extra?.memberId, authInfo.clientId]),
	);
}
function owner(principal: string) {
	return principalSchema.parse(JSON.parse(principal));
}

async function authorized(
	principal: string,
	client: Pick<PoolClient, "query"> = pool,
) {
	const [userId, clientId] = owner(principal);
	const result = await client.query(
		`SELECT 1 FROM oauth_consent c
		 JOIN "user" u ON u.id=c.user_id
		 JOIN oauth_client a ON a.client_id=c.client_id
		 WHERE c.user_id=$1 AND c.client_id=$2 AND a.disabled IS NOT TRUE
		   AND 'family:board'=ANY(c.scopes)
		 LIMIT 1`,
		[userId, clientId],
	);
	return result.rowCount === 1;
}

export const messagePosted: ExperimentalMcpEventDefinition = {
	name: postedName,
	description:
		"A message or reply was posted to the private Family Board. Choose a channel to narrow the subscription; omit it to watch the whole board. Only identifiers are sent, not message contents.",
	inputSchema: postedFilters,
	payloadSchema: messagePayload,
	authorizeDiscovery: ({ principal }) => authorized(principal),
	authorize: (_, { principal }) => authorized(principal),
};

export const reactionChanged: ExperimentalMcpEventDefinition = {
	name: reactionName,
	description:
		"A reaction was added to or removed from one Family Board message or reply. A message ID is required. Use the event as a signal to read the current tally, not as a vote counter. No message contents are sent.",
	inputSchema: reactionFilters,
	payloadSchema: reactionPayload,
	authorizeDiscovery: ({ principal }) => authorized(principal),
	authorize: (_, { principal }) => authorized(principal),
};

async function transaction<T>(run: (client: PoolClient) => Promise<T>) {
	const client = await pool.connect();
	try {
		await client.query("BEGIN");
		await client.query("SET LOCAL lock_timeout = '3s'");
		await client.query("SET LOCAL statement_timeout = '4s'");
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
function forbidden() {
	return new ProtocolError(-32012, "Forbidden");
}
function exhausted() {
	return new ProtocolError(-32013, "Subscription limit", {
		limit: "subscriptions",
		max: userLimit,
	});
}
function field(id: string, name: string) {
	return `${id}:${name}`;
}

type Row = {
	id: string;
	user_id: string;
	client_id: string;
	name: string;
	args: Record<string, unknown>;
	callback: string | null;
	secret: string | null;
	previous_secret: string | null;
	previous_secret_until: Date | null;
	verified_at: Date | null;
	active_since: Date | null;
	expires_at: Date | null;
	pending_operation: string | null;
	pending_until: Date | null;
};

export const subscriptions: ExperimentalMcpSubscriptionStore = {
	async prepare(key) {
		try {
			callbackTarget(key.url);
		} catch {
			throw forbidden();
		}
		const [userId, clientId] = owner(key.principal);
		return transaction(async (client) => {
			// Serialize admissions and cleanup (bounded family-only volume).
			await client.query("SELECT pg_advisory_xact_lock(74102391)");
			if (!(await authorized(key.principal, client))) throw forbidden();
			await client.query(`DELETE FROM family_event_subscription
			 WHERE (expires_at IS NULL OR expires_at < now())
			   AND (pending_until IS NULL OR pending_until < now())
			   AND (last_attempt_at IS NULL OR last_attempt_at < now() - interval '1 minute')`);
			const recent = await client.query(
				`SELECT 1 FROM family_event_subscription
			 WHERE user_id=$1 AND last_attempt_at > now()-interval '2 seconds' LIMIT 1`,
				[userId],
			);
			if (recent.rowCount) throw exhausted();
			const existing = await client.query(
				"SELECT 1 FROM family_event_subscription WHERE id=$1",
				[key.id],
			);
			if (!existing.rowCount) {
				const counts = await client.query<{ total: number; owned: number }>(
					`SELECT count(*)::int total, count(*) FILTER (WHERE user_id=$1)::int owned
					 FROM family_event_subscription`,
					[userId],
				);
				if (
					counts.rows[0]!.total >= globalLimit ||
					counts.rows[0]!.owned >= userLimit
				)
					throw exhausted();
			}
			const operation = randomUUID();
			await client.query(
				`INSERT INTO family_event_subscription
			 (id,user_id,client_id,name,args,pending_operation,pending_until,last_attempt_at)
			 VALUES ($1,$2,$3,$4,$5,$6,now()+interval '45 seconds',now())
			 ON CONFLICT(id) DO UPDATE SET pending_operation=$6,
			  pending_until=now()+interval '45 seconds',last_attempt_at=now()
			 WHERE family_event_subscription.user_id=$2 AND family_event_subscription.client_id=$3`,
				[
					key.id,
					userId,
					clientId,
					key.name,
					JSON.stringify(key.arguments),
					operation,
				],
			);
			return operation;
		});
	},
	async upsert(subscription, _, operationId) {
		const [userId, clientId] = owner(subscription.principal);
		if (!subscription.refreshBefore) throw forbidden();
		return transaction(async (client) => {
			if (!(await authorized(subscription.principal, client)))
				throw forbidden();
			const result = await client.query<Row>(
				`SELECT * FROM family_event_subscription WHERE id=$1 AND user_id=$2 AND client_id=$3
				 AND pending_operation=$4 AND pending_until>now() FOR UPDATE`,
				[subscription.id, userId, clientId, operationId],
			);
			const row = result.rows[0];
			if (!row) throw new Error("Stale reservation");
			const same =
				row.secret &&
				equalString(
					decrypt(secretKey(), field(row.id, "secret"), row.secret),
					subscription.secret,
				);
			const previous =
				!same && row.secret
					? encrypt(
							secretKey(),
							field(row.id, "previous"),
							decrypt(secretKey(), field(row.id, "secret"), row.secret),
						)
					: same
						? row.previous_secret
						: null;
			const previousUntil =
				!same && row.secret
					? new Date(Date.now() + 5 * 60_000)
					: same
						? row.previous_secret_until
						: null;
			await client.query(
				`UPDATE family_event_subscription SET callback=$2,secret=$3,
			 previous_secret=$4,previous_secret_until=$5,
			 verified_at=CASE WHEN $7 AND verified_at>now()-interval '12 hours' THEN verified_at ELSE now() END,
			 active_since=CASE WHEN expires_at>now() AND active_since IS NOT NULL THEN active_since ELSE now() END,
			 expires_at=$6,pending_operation=NULL,pending_until=NULL WHERE id=$1`,
				[
					row.id,
					encrypt(secretKey(), field(row.id, "callback"), subscription.url),
					encrypt(secretKey(), field(row.id, "secret"), subscription.secret),
					previous,
					previousUntil,
					subscription.refreshBefore,
					!!same,
				],
			);
			return { cursor: null, truncated: subscription.cursor !== null };
		});
	},
	async remove(key) {
		const [userId, clientId] = owner(key.principal);
		const result = await pool.query(
			"DELETE FROM family_event_subscription WHERE id=$1 AND user_id=$2 AND client_id=$3",
			[key.id, userId, clientId],
		);
		// Idempotent cancellation; deleting also invalidates any outstanding prepare token.
		return result.rowCount !== null;
	},
};

export const webhookDelivery: ExperimentalMcpWebhookDelivery = {
	async verifyEndpoint(target, context) {
		try {
			callbackTarget(target.url);
			const cached = await pool.query<Row>(
				"SELECT * FROM family_event_subscription WHERE id=$1 AND verified_at>now()-interval '12 hours'",
				[target.id],
			);
			const row = cached.rows[0];
			if (
				row?.callback &&
				row.secret &&
				equalString(
					decrypt(secretKey(), field(row.id, "callback"), row.callback),
					target.url,
				) &&
				equalString(
					decrypt(secretKey(), field(row.id, "secret"), row.secret),
					target.secret,
				)
			)
				return { verified: true };
			if (context.signal.aborted) return { verified: false, reason: "timeout" };
			const challenge = randomUUID();
			const response = await sendWebhook(
				target.url,
				signedBody(
					target.id,
					`msg_verification_${randomUUID()}`,
					{ type: "verification", challenge },
					target.secret,
				),
				context.signal,
			);
			if (response.status < 200 || response.status >= 300)
				return {
					verified: false,
					reason: response.status >= 500 ? "http_5xx" : "http_4xx",
				};
			const body = JSON.parse(response.body);
			return typeof body.challenge === "string" &&
				equalString(body.challenge, challenge)
				? { verified: true }
				: { verified: false, reason: "challenge_failed" };
		} catch {
			return {
				verified: false,
				reason: context.signal.aborted ? "timeout" : "challenge_failed",
			};
		}
	},
};

const occurrenceBase = z.strictObject({
	eventId: id,
	timestamp: z.iso.datetime(),
	cursor: z.null(),
});
const occurrenceSchema = z.discriminatedUnion("name", [
	occurrenceBase.extend({ name: z.literal(postedName), data: messagePayload }),
	occurrenceBase.extend({
		name: z.literal(reactionName),
		data: reactionPayload,
	}),
]);
const deliverySchema = z.strictObject({
	subscriptionId: z.string().regex(/^sub_[a-f0-9]{64}$/),
	occurrence: occurrenceSchema,
});
type Occurrence = z.infer<typeof occurrenceSchema>;
type Delivery = z.infer<typeof deliverySchema>;

/** The board's durable watcher supplies events for all clients. Never copy message contents. */
export function occurrenceFromBoard(event: BoardEventView): Occurrence | null {
	if (
		event.type !== "message.posted" &&
		event.type !== "reaction.added" &&
		event.type !== "reaction.removed"
	)
		return null;
	const m = event.message;
	if (!m) return null;
	const base = {
		eventId:
			"evt_" +
			createHash("sha256")
				.update(`family-board:${event.cursor}:${m.id}`)
				.digest("hex"),
		timestamp: new Date(event.createdAt).toISOString(),
		cursor: null,
	};
	const target = {
		board_name: "Family Board",
		channel_id: m.channel,
		message_id: m.id,
		thread_id: m.re ?? m.id,
	};
	if (event.type === "message.posted") {
		return occurrenceSchema.parse({
			...base,
			name: postedName,
			data: { ...target, actor_id: m.by.actor },
		});
	}
	const reaction = reactionFromKey(event.payload.emoji);
	if (!reaction || m.deleted) return null;
	return occurrenceSchema.parse({
		...base,
		name: reactionName,
		data: {
			...target,
			actor_id: event.payload.by.actor,
			action: event.type === "reaction.added" ? "added" : "removed",
			emoji: reaction.emoji,
		},
	});
}

async function dispatch(message: Delivery) {
	if (!process.env.VERCEL) {
		await deliverBoardEvent(message);
		return;
	}
	// The board watcher acks after enqueue. Retries publish with stable idempotency keys.
	await send(eventTopic, message, {
		idempotencyKey: createHash("sha256")
			.update(`${message.subscriptionId}:${message.occurrence.eventId}`)
			.digest("hex"),
		retentionSeconds: 3600,
	});
}

export async function enqueueBoardEvent(
	event: BoardEventView,
	dispatchDelivery: (message: Delivery) => Promise<void> = dispatch,
) {
	const occurrence = occurrenceFromBoard(event);
	if (!occurrence) return;
	const rows = await pool.query<{ id: string }>(
		`SELECT id FROM family_event_subscription
		 WHERE name=$1 AND active_since<=$2 AND expires_at>now()
		   AND callback IS NOT NULL AND secret IS NOT NULL
		   AND (args->>'channel' IS NULL OR args->>'channel'=$3)
		   AND ($4::text IS NULL OR args->>'message_id'=$4)
		   AND ($3 <> 'private' AND $3 NOT LIKE 'private/%' OR EXISTS (
		     SELECT 1 FROM family_private_channel_member m
		     WHERE m.path=$3 AND m.user_id=family_event_subscription.user_id
		   ))`,
		[
			occurrence.name,
			occurrence.timestamp,
			occurrence.data.channel_id,
			occurrence.name === reactionName ? occurrence.data.message_id : null,
		],
	);
	for (const row of rows.rows) {
		await dispatchDelivery({ subscriptionId: row.id, occurrence });
	}
}

export async function deliverBoardEvent(
	raw: unknown,
	sendSigned = sendWebhook,
) {
	const parsed = deliverySchema.safeParse(raw);
	if (!parsed.success) return;
	const { subscriptionId, occurrence } = parsed.data;
	return transaction(async (client) => {
		// Hold the subscription row while starting the bounded delivery. Unsubscribe waits for
		// any in-flight attempt to finish; later deliveries cannot pass the gate.
		const result = await client.query<Row>(
			`SELECT * FROM family_event_subscription
		 WHERE id=$1 AND name=$2 AND active_since<=$3 AND expires_at>now()
		  AND callback IS NOT NULL AND secret IS NOT NULL FOR UPDATE`,
			[subscriptionId, occurrence.name, occurrence.timestamp],
		);
		const row = result.rows[0];
		if (!row || !row.callback || !row.secret || !row.expires_at) return;
		const principal = JSON.stringify([row.user_id, row.client_id]);
		if (occurrence.name === reactionName) {
			const args = reactionFilters.safeParse(row.args);
			if (!args.success || args.data.message_id !== occurrence.data.message_id)
				return;
		} else {
			const args = postedFilters.safeParse(row.args);
			if (
				!args.success ||
				(args.data.channel && args.data.channel !== occurrence.data.channel_id)
			)
				return;
		}
		if (!(await authorized(principal, client))) {
			await client.query("DELETE FROM family_event_subscription WHERE id=$1", [
				row.id,
			]);
			return;
		}
		// Lock this user's membership through the bounded delivery. A revocation waits
		// for any send that already started; queued deliveries then fail closed.
		if (
			!(await canReadChannel(
				row.user_id,
				occurrence.data.channel_id,
				client,
				true,
			))
		)
			return;
		await experimental_validateMcpEventDelivery({
			event: {
				...(occurrence.name === reactionName ? reactionChanged : messagePosted),
				authorize: (_, ctx) => authorized(ctx.principal, client),
			},
			subscription: {
				principal,
				name: row.name,
				arguments: row.args,
				refreshBefore: row.expires_at.toISOString(),
			},
			payload: occurrence.data,
		});
		const previous =
			row.previous_secret &&
			row.previous_secret_until &&
			row.previous_secret_until > new Date()
				? decrypt(secretKey(), field(row.id, "previous"), row.previous_secret)
				: undefined;
		let response: { status: number; body: string };
		try {
			response = await sendSigned(
				decrypt(secretKey(), field(row.id, "callback"), row.callback),
				signedBody(
					row.id,
					occurrence.eventId,
					occurrence,
					decrypt(secretKey(), field(row.id, "secret"), row.secret),
					previous,
				),
			);
		} catch {
			throw new Error("Webhook delivery failed");
		}
		if (response.status >= 200 && response.status < 300) return;
		if (
			response.status >= 400 &&
			response.status < 500 &&
			![408, 429].includes(response.status)
		)
			return;
		// Fixed category only; never include the target URL or the callback response.
		throw new Error("Webhook delivery failed");
	});
}
