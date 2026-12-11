// Synthetic lifecycle tests for the isolated dev database. No external webhook is called.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { Webhook } from "standardwebhooks";
import { ENV } from "../src/env.server";
import {
	callbackTarget,
	decrypt,
	encrypt,
	equalString,
	isPublicIpv4,
	signedBody,
} from "../src/lib/event-webhook";
import {
	deliverBoardEvent,
	messagePosted,
	subscriptions,
	webhookDelivery,
} from "../src/lib/mcp-events";
import type {
	ExperimentalMcpEventContext,
	ExperimentalMcpSubscriptionKey,
} from "mcp-handler";

assert.equal(new URL(ENV.BETTER_AUTH_URL).hostname, "localhost");
assert.equal(
	new URL(ENV.DATABASE_URL).hostname,
	"ep-spring-resonance-amxd0fcx-pooler.c-5.us-east-1.aws.neon.tech",
);
const pool = new Pool({ connectionString: ENV.DATABASE_URL, max: 1 });
const tag = randomUUID();
const memberId = "test-mcp-events-" + tag;
const clientId = "test-mcp-client-" + tag;
const secret = "whsec_" + randomBytes(32).toString("base64");
const callback =
	"https://connectors.api.openai.com/webhook/mcp-events/" +
	randomBytes(16).toString("hex");
const principal = JSON.stringify([memberId, clientId]);
const context: ExperimentalMcpEventContext = {
	principal,
	signal: AbortSignal.timeout(45_000),
	authInfo: {
		token: "synthetic",
		clientId,
		scopes: ["family:board"],
		extra: { memberId },
	},
};
const key: ExperimentalMcpSubscriptionKey = {
	id: "sub_" + createHash("sha256").update(tag).digest("hex"),
	principal,
	name: messagePosted.name,
	arguments: { channel: "synthetic" },
	url: callback,
};
const grant = {
	...key,
	secret,
	refreshBefore: new Date(Date.now() + 3600000).toISOString(),
	cursor: null,
};
const occurrence = {
	eventId: "evt_synthetic_" + tag,
	name: messagePosted.name,
	timestamp: "",
	data: {
		board_name: "Family Board",
		channel_id: "synthetic",
		message_id: "msg_synthetic",
		thread_id: "msg_synthetic",
		actor_id: "synthetic",
	},
	cursor: null,
};

assert.equal(callbackTarget(callback).href, callback);
for (const url of [
	"http://example.test/",
	"https://example.test/",
	"https://connectors.api.openai.com/other",
	callback + "?other=1",
])
	assert.throws(() => callbackTarget(url));
assert.ok(isPublicIpv4("1.1.1.1"));
for (const ip of [
	"127.0.0.1",
	"10.0.0.1",
	"169.254.169.254",
	"192.168.0.1",
	"100.64.0.1",
	"::1",
])
	assert.equal(isPublicIpv4(ip), false);
const master = randomUUID();
const encrypted = encrypt(master, "field", secret);
assert.notEqual(encrypted, secret);
assert.equal(decrypt(master, "field", encrypted), secret);
assert.throws(() => decrypt(master, "another-field", encrypted));
assert.ok(equalString("same", "same") && !equalString("one", "two"));
const packet = signedBody(key.id, "evt_test", { fake: true }, secret);
assert.deepEqual(new Webhook(secret).verify(packet.body, packet.headers), {
	fake: true,
});
console.log(
	"PASS: callback allowlist, IP classification, authenticated encryption, Standard Webhooks signatures.",
);

try {
	await pool.query(
		'INSERT INTO "user"(id,name,email,created_at,updated_at) VALUES($1,$2,$3,now(),now())',
		[memberId, "Synthetic test", tag + "@example.test"],
	);
	await pool.query(
		"INSERT INTO oauth_client(id,client_id,redirect_uris,disabled) VALUES($1,$2,$3,false)",
		[clientId, clientId, ["https://example.test/cb"]],
	);
	await pool.query(
		"INSERT INTO oauth_consent(id,client_id,user_id,scopes) VALUES($1,$2,$3,$4)",
		["consent-" + tag, clientId, memberId, ["family:board"]],
	);
	assert.equal(await messagePosted.authorize(key.arguments, context), true);
	const operation = await subscriptions.prepare(key, context);
	// Simulate already-verified endpoint for trusted storage adapter testing; production
	// only calls upsert after the SDK performs a real signed challenge.
	assert.deepEqual(await subscriptions.upsert(grant, context, operation), {
		cursor: null,
		truncated: false,
	});
	assert.deepEqual(await webhookDelivery.verifyEndpoint(grant, context), {
		verified: true,
	}); // cached proof; no HTTP
	occurrence.timestamp = new Date(Date.now() + 1000).toISOString();
	let deliveries = 0;
	const fakeReceiver = async (
		url: string,
		packet: ReturnType<typeof signedBody>,
	) => {
		assert.equal(url, callback);
		assert.equal(packet.headers["X-MCP-Subscription-Id"], key.id);
		const actual = new Webhook(secret).verify(packet.body, packet.headers);
		assert.deepEqual(actual, occurrence);
		deliveries++;
		return { status: 200, body: "" };
	};
	await deliverBoardEvent({ subscriptionId: key.id, occurrence }, fakeReceiver);
	assert.equal(deliveries, 1);
	await deliverBoardEvent(
		{
			subscriptionId: key.id,
			occurrence: {
				...occurrence,
				data: { ...occurrence.data, channel_id: "other" },
			},
		},
		fakeReceiver,
	);
	await deliverBoardEvent(
		{
			subscriptionId: key.id,
			occurrence: { ...occurrence, timestamp: "2000-01-01T00:00:00.000Z" },
		},
		fakeReceiver,
	);
	assert.equal(
		deliveries,
		1,
		"Nonmatching filters and pre-subscription history are not sent",
	);
	await subscriptions.remove(key, context);
	await deliverBoardEvent({ subscriptionId: key.id, occurrence }, fakeReceiver);
	assert.equal(deliveries, 1, "Cancellation gates queued events");
	await new Promise((resolve) => setTimeout(resolve, 2100));
	const second = await subscriptions.prepare(key, context);
	await subscriptions.remove(key, context);
	await assert.rejects(
		subscriptions.upsert(grant, context, second),
		"A cancelled pending operation cannot revive a subscription",
	);
	await new Promise((resolve) => setTimeout(resolve, 2100));
	const third = await subscriptions.prepare(key, context);
	await subscriptions.upsert(grant, context, third);
	occurrence.timestamp = new Date(Date.now() + 1000).toISOString();
	await pool.query("DELETE FROM oauth_consent WHERE id=$1", ["consent-" + tag]);
	await deliverBoardEvent({ subscriptionId: key.id, occurrence }, fakeReceiver);
	assert.equal(deliveries, 1, "Revoked OAuth consent prevents queued delivery");
	assert.equal(await messagePosted.authorize({}, context), false);
	console.log(
		"PASS: durable subscription, encrypted secret, signed event, channel/age matching, cancellation fencing, and OAuth revocation.",
	);
} finally {
	await pool.query("DELETE FROM family_event_subscription WHERE user_id=$1", [
		memberId,
	]);
	await pool.query("DELETE FROM oauth_client WHERE client_id=$1", [clientId]);
	await pool.query('DELETE FROM "user" WHERE id=$1', [memberId]);
	await pool.end();
}
