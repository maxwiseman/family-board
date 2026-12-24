import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import {
	follow,
	positionToken,
	publish,
	resume,
	topicFor,
} from "../src/lib/push";

const url = process.env.TEST_REDIS_URL;
assert(url);
assert.equal(new URL(url).hostname, "127.0.0.1");
const secret = randomUUID();
const alice = topicFor(secret, "alice");
const bob = topicFor(secret, "bob");
assert(!alice.includes("alice"));
const binding = "test-credential";
const position = {
	topic: alice,
	revision: "opaque",
	expires: Date.now() + 60000,
};
const proof = positionToken(secret, binding, position);
assert.deepEqual(resume(secret, binding, proof), position);
assert.equal(resume(secret, "different", proof), undefined);
assert.equal(resume(secret, binding, proof + "A"), undefined);
assert.equal(
	resume(
		secret,
		binding,
		positionToken(secret, binding, { ...position, expires: 0 }),
	),
	undefined,
);
const seen: string[] = [];
const start = () => {
	const controller = new AbortController();
	const done = follow(url, alice, controller.signal, async (version) => {
		seen.push(version);
	});
	return async () => {
		controller.abort();
		await done;
	};
};
async function received(count: number) {
	for (let i = 0; i < 100 && seen.length < count; i++) await wait(25);
	assert.equal(seen.length, count);
}
let stop = start();
await received(1);
assert.equal(seen[0], "empty");
await publish(url, [bob]);
await wait(100);
assert.equal(seen.length, 1);
await publish(url, [alice, bob]);
await received(2);
await stop();
stop = start();
await received(3);
assert.equal(seen[2], seen[1]);
await stop();
await publish(url, [alice]);
stop = start();
await received(4);
assert.notEqual(seen[3], seen[2]);
await stop();
console.log(
	"PASS scoped push, socket cancellation, retained revision, resume binding and expiry",
);
