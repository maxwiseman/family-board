// Verify persisted data-plane grants independently of the application's new middleware.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { board } from "@vercel/board";
import { postgres } from "@vercel/board/backend-postgres";
import { ENV } from "../src/env.server";
import { localBlob } from "../src/lib/local-blob";

assert.equal(new URL(ENV.BETTER_AUTH_URL).hostname, "localhost");
assert.equal(
	new URL(ENV.DATABASE_URL).hostname,
	"ep-spring-resonance-amxd0fcx-pooler.c-5.us-east-1.aws.neon.tech",
);
assert.ok(process.env.PRIVATE_CHANNEL_SMOKE_FIXTURE);
const fixtures = JSON.parse(
	readFileSync(process.env.PRIVATE_CHANNEL_SMOKE_FIXTURE, "utf8"),
);
const backend = postgres({
	connectionString: ENV.DATABASE_URL,
	autoMigrate: true,
	blob: localBlob(),
});
const endpoint = ENV.BETTER_AUTH_URL + "/api/legacy-board";
let current = fixtures.nonmemberId;
const legacy = board({
	url: endpoint,
	basePath: "/api/legacy-board",
	backend,
	authenticate: async () => ({
		id: `family:member:${current}`,
		kind: "person",
		handle: "Legacy-smoke",
	}),
});
const send = (path: string) =>
	legacy.fetch(
		new Request(endpoint + path, {
			headers: {
				"x-board-can": "*=read,post,react,label,manage",
				accept: "application/json",
			},
		}),
	);
try {
	for (const user of [fixtures.nonmemberId, fixtures.revokedId]) {
		current = user;
		assert.equal((await send("/messages/" + fixtures.publicId)).status, 200);
		for (const id of [
			fixtures.privateId,
			fixtures.privateReplyId,
			fixtures.privateTaskId,
		]) {
			assert.equal((await send("/messages/" + id)).status, 404);
		}
		const response = await send("/channels?limit=500");
		assert.equal(response.status, 200);
		const list = (await response.json()) as { channels: { path: string }[] };
		assert.ok(!list.channels.some((c) => c.path === fixtures.path));
	}
	current = fixtures.ownerId;
	assert.equal((await send("/messages/" + fixtures.privateId)).status, 200);
	console.log(
		"PASS: persisted Board grants reject both never-authorized and revoked legacy wildcard readers; public and owner controls pass.",
	);
} finally {
	await backend.close();
}
