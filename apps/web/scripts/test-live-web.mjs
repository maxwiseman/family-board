import { mock } from "bun:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";

let cleanup;
let refreshes = 0;
const connections = [];
mock.module("react", () => ({
	useEffect: (setup) => {
		cleanup = setup();
	},
	useState: () => ["connecting", () => {}],
}));
mock.module("../src/app/dashboard/board-api", () => ({
	invalidateBoard: () => {
		refreshes++;
	},
}));
globalThis.window = Object.assign(new EventTarget(), {
	setTimeout,
	clearTimeout,
});
globalThis.document = Object.assign(new EventTarget(), { hidden: true });
Object.defineProperty(globalThis, "navigator", { value: { onLine: true } });
globalThis.EventSource = class extends EventTarget {
	closed = false;
	constructor(url) {
		super();
		assert.equal(url, "/api/family/events?push=2");
		connections.push(this);
	}
	close() {
		this.closed = true;
	}
};
const { useLiveBoard } = await import("../src/app/dashboard/live");
// biome-ignore lint/correctness/useHookAtTopLevel: this harness supplies a mock effect lifecycle.
useLiveBoard();
assert.equal(connections.length, 0);
function hidden(value) {
	document.hidden = value;
	document.dispatchEvent(new Event("visibilitychange"));
}
hidden(false);
assert.equal(connections.length, 1);
connections[0].dispatchEvent(new Event("board"));
hidden(true);
assert(connections[0].closed);
await wait(200);
assert.equal(refreshes, 0);
hidden(false);
window.dispatchEvent(new Event("pageshow"));
assert.equal(connections.length, 2);
for (let i = 0; i < 5; i++) connections[1].dispatchEvent(new Event("board"));
await wait(200);
assert.equal(refreshes, 1);
cleanup();
assert(connections[1].closed);
hidden(false);
assert.equal(connections.length, 2);
console.log("PASS hidden tab, burst coalescing, page restoration, unmount");
