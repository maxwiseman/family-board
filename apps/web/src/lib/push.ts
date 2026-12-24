import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { Redis } from "ioredis";

// Redis only sees keyed, pseudonymous subscriptions and random revision stamps.
// No auth token, channel path, Board cursor, or message is published.
export function pushURL() {
	const url = process.env.FAMILY_BOARD_REDIS_URL;
	if (!url) return;
	const parsed = new URL(url);
	if (
		parsed.protocol !== "rediss:" &&
		!(
			parsed.protocol === "redis:" &&
			!process.env.VERCEL &&
			["localhost", "127.0.0.1"].includes(parsed.hostname)
		)
	)
		throw new Error("Push requires TLS");
	return url;
}

function mac(secret: string, label: string, data: string) {
	return createHmac("sha256", secret)
		.update("family-push-v2:" + label + "\0" + data)
		.digest("base64url");
}

export function topicFor(secret: string, user: string) {
	return "fb:" + mac(secret, "member", user);
}

export type Position = {
	topic: string;
	revision: string;
	expires: number;
	after?: string;
};

// This resume proof only permits waiting for a wake. Before disclosing even
// an invalidation we check the actual session and its owner again.
export function positionToken(
	secret: string,
	binding: string,
	position: Position,
) {
	const data = Buffer.from(JSON.stringify(position)).toString("base64url");
	return data + "." + mac(secret, "resume", JSON.stringify([binding, data]));
}

export function resume(
	secret: string,
	binding: string,
	token: string | null,
): Position | undefined {
	if (!binding || !token || token.length > 2048) return;
	const [data, signature, extra] = token.split(".");
	if (!data || !signature || extra !== undefined) return;
	const expected = Buffer.from(
		mac(secret, "resume", JSON.stringify([binding, data])),
	);
	const supplied = Buffer.from(signature);
	if (
		expected.length !== supplied.length ||
		!timingSafeEqual(expected, supplied)
	)
		return;
	const position: Position = JSON.parse(
		Buffer.from(data, "base64url").toString(),
	);
	if (position.expires > Date.now()) return position;
}

function connection(url: string) {
	const redis = new Redis(url, {
		connectTimeout: 5000,
		commandTimeout: 8000,
		enableReadyCheck: false,
		retryStrategy: () => null,
		maxRetriesPerRequest: 0,
	});
	redis.on("error", () => {}); // commands reject; never log connection strings
	return redis;
}

export async function publish(url: string, topics: string[]) {
	if (!topics.length) return;
	const client = connection(url);
	try {
		await Promise.all(
			[...new Set(topics)].map(async (topic) => {
				const revision = randomUUID();
				const results = await client
					.multi()
					.set(topic, revision, "EX", 604800)
					.publish(topic, revision)
					.exec();
				if (!results || results.some(([error]) => error))
					throw new Error("Push failed");
			}),
		);
	} finally {
		client.disconnect();
	}
}

// Subscribe BEFORE reading the retained stamp, closing the snapshot race.
// Serialize delivery and coalesce bursts. If the socket dies, force the SSE
// client to resume and compare revisions again rather than silently missing data.
export async function follow(
	url: string,
	topic: string,
	signal: AbortSignal,
	receive: (revision: string) => Promise<void>,
) {
	if (signal.aborted) return;
	const subscriber = connection(url);
	let reader: Redis | undefined;
	let wake: (() => void) | undefined;
	let dirty = true;
	let closed = false;
	function close() {
		closed = true;
		wake?.();
		subscriber.disconnect();
		reader?.disconnect();
	}
	signal.addEventListener("abort", close, { once: true });
	subscriber.once("close", close);
	subscriber.on("message", () => {
		dirty = true;
		wake?.();
	});
	try {
		await subscriber.subscribe(topic);
		while (!closed) {
			if (!dirty)
				await new Promise<void>((resolve) => {
					wake = resolve;
				});
			if (closed) break;
			dirty = false;
			// A short-lived command socket avoids parking a second connection.
			const lookup = connection(url);
			reader = lookup;
			try {
				const revision = await lookup.get(topic);
				if (!closed) await receive(revision ?? "empty");
			} finally {
				lookup.disconnect();
			}
		}
	} finally {
		signal.removeEventListener("abort", close);
		close();
	}
}
