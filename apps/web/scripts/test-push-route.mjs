// Synthetic session and database adapters. Real route, TCP broker and frame parser.
import { mock } from "bun:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

const url = process.env.TEST_REDIS_URL;
assert.equal(new URL(url).hostname, "127.0.0.1");
process.env.FAMILY_BOARD_REDIS_URL = url;
const secret = randomUUID();
let valid = true;
let calls = 0;
let allowed = true;
const id = randomUUID();
mock.module("server-only", () => ({}));
mock.module("@/env.server", () => ({ ENV: { BETTER_AUTH_SECRET: secret } }));
mock.module("@/services", () => ({
	auth: {
		api: {
			getSession: async () => {
				calls++;
				return valid
					? {
							user: { id },
							session: { expiresAt: new Date(Date.now() + 600000) },
						}
					: null;
			},
		},
	},
	db: { execute: async () => ({ rows: allowed ? [{ id }] : [] }) },
}));
mock.module("@/lib/private-channels", () => ({
	canReadChannel: async () => allowed,
	privateChannelsFor: async () => [],
}));
mock.module("@/lib/family-board", () => ({
	familyBoard: () => ({
		eventPage: async () => ({ events: [], cursor: "sample" }),
	}),
}));
const { GET } = await import("../src/app/api/family/events/route");
const { notifyEvent, notifyMembers } = await import("../src/lib/push-publish");
const open = async (last) => {
	const headers = { authorization: "Bearer test" };
	if (last) headers["last-event-id"] = last;
	const response = await GET(
		new Request("http://localhost/api/family/events?push=2", { headers }),
	);
	assert.equal(response.status, 200);
	const stream = response.body.pipeThrough(new TextDecoderStream()).getReader();
	assert.match((await stream.read()).value, /connected/);
	return stream;
};
let stream = await open();
const frame = async () => {
	const { value } = await stream.read();
	assert.match(value, /event: board\ndata: {"type":"invalidate"}/);
	assert(!value.includes("private/") && !value.includes("secret message"));
	return value.match(/id: (.+)/)[1];
};
let cursor = await frame();
await stream.cancel();
stream = await open(cursor);
await wait(250);
assert.equal(calls, 1, "idle rotation must not even query auth");
for (const type of ["message.posted", "reaction.added", "channel.created"]) {
	await notifyEvent({
		type,
		payload: { channel: "private/test" },
		message: { channel: "private/test", text: "secret message" },
	});
	const next = await frame();
	assert.notEqual(next, cursor);
	cursor = next;
}
allowed = false;
await notifyEvent({
	type: "reaction.removed",
	payload: { channel: "private/test" },
});
await wait(150);
assert.equal(calls, 4, "removed members must not get new private event wakes");
await stream.cancel();
await notifyMembers([id]);
stream = await open(cursor);
cursor = await frame();
valid = false;
await notifyMembers([id]);
assert.equal((await stream.read()).done, true);
assert.equal(
	(await GET(new Request("http://localhost/api/family/events?push=2"))).status,
	401,
);
console.log(
	"PASS push route, idle rotation, messages/reactions/channels, revocation, offline catch-up and logout",
);
