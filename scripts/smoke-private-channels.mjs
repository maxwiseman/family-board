import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const env = Object.fromEntries(
	readFileSync(new URL("../apps/web/.env", import.meta.url), "utf8")
		.split("\n")
		.filter((line) => line.includes("=") && !line.startsWith("#"))
		.map((line) => {
			const pos = line.indexOf("=");
			return [line.slice(0, pos), line.slice(pos + 1)];
		}),
);
const origin = env.BETTER_AUTH_URL;
assert.equal(new URL(origin).hostname, "localhost");
assert.equal(
	new URL(env.DATABASE_URL).hostname,
	"ep-spring-resonance-amxd0fcx-pooler.c-5.us-east-1.aws.neon.tech",
);
const headers = { origin, "content-type": "application/json" };
const request = (path, init) =>
	fetch(origin + path, {
		...init,
		signal: init?.signal ?? AbortSignal.timeout(15000),
	});
const token = randomUUID();

const signup = async (name) => {
	const response = await request("/api/auth/sign-up/email", {
		method: "POST",
		headers: { ...headers, "x-family-invite": env.FAMILY_INVITE_CODE },
		body: JSON.stringify({
			name,
			email: `acl-${name}-${token}@example.test`,
			password: randomUUID() + "a!",
		}),
	});
	assert.equal(response.status, 200);
	const cookie = response.headers
		.getSetCookie()
		.map((s) => s.split(";")[0])
		.join("; ");
	const bearer = response.headers.get("set-auth-token");
	const { user } = await response.json();
	assert.ok(cookie && user.id);
	return { cookie, bearer, id: user.id };
};
const [alice, bob, eve] = await Promise.all([
	signup("Alice"),
	signup("Bob"),
	signup("Eve"),
]);
const family = (identity, path, { body, method, extra, signal } = {}) =>
	request(`/api/family${path}`, {
		method: method ?? (body === undefined ? "GET" : "POST"),
		headers: {
			...headers,
			...(identity.bearerOnly
				? { authorization: `Bearer ${identity.bearer}` }
				: { cookie: identity.cookie }),
			...extra,
		},
		body:
			body === undefined
				? undefined
				: typeof body === "string"
					? body
					: JSON.stringify(body),
		signal,
	});
const ok = async (promise) => {
	const r = await promise;
	if (!r.ok)
		throw Error(`Expected success: ${r.status} ${r.url}: ${await r.text()}`);
	return r.json();
};
const reject = async (promise, expected = [403, 404]) => {
	const r = await promise;
	assert.ok(
		expected.includes(r.status),
		`Expected denial: ${r.status} ${r.url}`,
	);
	await r.text();
};
const create = (name, memberIds) =>
	ok(family(alice, "/channels", { body: { name, memberIds } }));
const channel = await create("Private test " + token, [bob.id]);
const second = await create("Second private " + token, [bob.id]);
const personal = await create("Owner-only " + token, []);
assert.deepEqual(
	(
		await ok(
			family(alice, "/channels?members=" + encodeURIComponent(personal.path)),
		)
	).memberIds,
	[alice.id],
);
assert.ok(
	!(await ok(family(bob, "/channels"))).channels.some(
		(c) => c.path === personal.path,
	),
);
const { path } = channel;
assert.match(path, /^private\/[a-f0-9]{32}$/);
assert.equal(channel.canManage, true);
const update = (identity, memberIds) =>
	family(identity, "/channels", { method: "PATCH", body: { path, memberIds } });
await reject(update(bob, [eve.id]));
await reject(update(eve, [eve.id]));
await reject(family(bob, "/channels?members=" + encodeURIComponent(path)));
assert.deepEqual(
	(
		await ok(family(alice, "/channels?members=" + encodeURIComponent(path)))
	).memberIds.sort(),
	[alice.id, bob.id].sort(),
);
const channels = async (identity) =>
	(await ok(family(identity, "/channels"))).channels;
assert.equal(
	(await channels(bob)).find((c) => c.path === path)?.canManage,
	false,
);
assert.ok(!(await channels(eve)).some((c) => c.path === path));

const publish = (identity, channel, text, attachments) =>
	family(identity, "/threads", { body: { channel, text, attachments } });
const thread = (identity, id) => family(identity, "/threads/" + id);
const reaction = (identity, id) =>
	family(identity, "/threads/" + id + "/reactions", { body: { emoji: "👍" } });
const task = (identity, channel, text) =>
	family(identity, "/tasks", { body: { channel, text } });

// Starting from either side, including a native session, must converge on one
// immutable pair, independent of existing named two-person channels.
const actorId = (person) => `family:member:${person.id}`;
const openDM = (identity, directMemberId) =>
	family(identity, "/channels", { body: { directMemberId } });
const incoming = await family(bob, "/events", {
	extra: { accept: "text/event-stream" },
	signal: AbortSignal.timeout(25000),
});
assert.equal(incoming.status, 200);
const [dm, reverse] = await Promise.all([
	ok(openDM(alice, actorId(bob))),
	ok(openDM({ ...bob, bearerOnly: true }, actorId(alice))),
]);
assert.equal(dm.path, reverse.path);
assert.match(dm.path, /^private\/[a-f0-9]{32}$/);
assert.ok(![path, second.path].includes(dm.path));
assert.equal(dm.name, "Bob");
assert.equal(reverse.name, "Alice");
for (const [person, peer, conversation] of [
	[alice, bob, dm],
	[bob, alice, reverse],
]) {
	assert.equal(conversation.canManage, false);
	assert.equal(conversation.private, true);
	assert.equal(conversation.directMemberId, actorId(peer));
	assert.deepEqual(
		(await channels(person)).filter((c) => c.directMemberId === actorId(peer)),
		[conversation],
	);
	await reject(
		family(person, "/channels?members=" + encodeURIComponent(dm.path)),
	);
	await reject(
		family(person, "/channels", {
			method: "PATCH",
			body: { path: dm.path, memberIds: [eve.id] },
		}),
	);
}
for (const target of [
	actorId(alice),
	actorId(bob) + "+codex",
	"family:member:missing-" + token,
]) {
	await reject(openDM(alice, target), [400]);
}
await reject(
	family(alice, "/channels", {
		body: { directMemberId: actorId(bob), memberIds: [eve.id] },
	}),
	[400],
);
assert.ok(!(await channels(eve)).some((c) => c.path === dm.path));
// An already-open stream must discover a DM even before anyone sends a message.
// It ends after the notice so the client can reconnect with the new grants.
const notices = await incoming.text();
assert.ok(notices.includes('"type":"channel.created"'));
assert.ok(notices.includes(JSON.stringify(dm.path)));
assert.ok(!notices.includes(actorId(alice)));
const directPost = await ok(publish(alice, dm.path, "Hello Bob"));
assert.equal((await ok(thread(bob, directPost.id))).message.text, "Hello Bob");
await reject(thread(eve, directPost.id));
await reject(publish(eve, dm.path, "Denied DM"));
console.log(
	"PASS DM creation, concurrent reuse, fixed membership and private access.",
);

const { id } = await ok(publish(alice, path, "Private root " + token));
const reply = await ok(
	family(bob, "/threads/" + id, { body: { text: "Private reply" } }),
);
const inlineRoute = `/threads?channel=${encodeURIComponent(path)}&replies=inline`;
const flat = (await ok(family(bob, inlineRoute))).threads;
assert.deepEqual(
	flat.map((message) => message.id),
	[id, reply.id],
);
assert.equal(flat[1].replyTo.id, id);
assert.equal(flat[1].replyTo.handle, flat[0].authorHandle);
const excluded = await family(eve, inlineRoute);
if (excluded.ok) assert.deepEqual((await excluded.json()).threads, []);
else assert.ok([403, 404].includes(excluded.status));
const threaded = (
	await ok(family(bob, `/threads?channel=${encodeURIComponent(path)}`))
).threads;
assert.deepEqual(
	threaded.map((message) => message.id),
	[id],
);
const privateTask = await ok(task(bob, path, "Private task"));
await ok(reaction(bob, reply.id));
const publicPath = "acl-smoke-" + token.slice(0, 8);
const publicPost = await ok(publish(eve, publicPath, "Public control"));
await ok(thread(bob, publicPost.id));
assert.equal((await ok(thread(bob, id))).replies[0].text, "Private reply");
const edit = (identity, id, text, revision) =>
	family(identity, "/threads/" + id, {
		method: "PATCH",
		body: { text, revision },
	});
const originalReply = (await ok(thread(bob, id))).replies[0];
assert.equal(originalReply.canEdit, true);
await reject(
	edit(eve, originalReply.id, "Outside member edit", originalReply.revision),
);
await reject(
	edit(alice, originalReply.id, "Other member edit", originalReply.revision),
);
await ok(
	edit(bob, originalReply.id, "Private reply edited", originalReply.revision),
);
assert.equal(
	(await ok(thread(alice, id))).replies[0].text,
	"Private reply edited",
);

for (const identifier of [id, reply.id, privateTask.id]) {
	await reject(thread(eve, identifier));
	await reject(
		family(eve, "/threads/" + identifier, {
			body: { text: "Should not write" },
		}),
	);
	await reject(reaction(eve, identifier));
}
const privateFeed = await family(
	eve,
	"/threads?channel=" + encodeURIComponent(path),
);
if (privateFeed.ok) assert.deepEqual((await privateFeed.json()).threads, []);
else assert.ok([403, 404].includes(privateFeed.status));
assert.ok(
	!(await ok(family(eve, "/tasks"))).tasks.some((t) => t.id === privateTask.id),
);
await reject(publish(eve, path, "Should not write"));
await reject(publish(bob, path + "/child", "Should not create a wider child"));
await reject(publish(eve, "private/example", "Reserved namespace"));

const upload = async (identity, channel) =>
	ok(
		family(identity, "/attachments", {
			body: "synthetic file",
			extra: {
				"content-type": "text/plain",
				"x-family-channel": channel,
				"x-filename": "private-test.txt",
			},
		}),
	);
assert.ok(bob.bearer, "Native sign-up should issue a bearer session");
const file = await upload({ ...bob, bearerOnly: true }, path);
await reject(family(eve, "/attachments/" + file.id));
await reject(publish(alice, publicPath, "Do not share", [file.id]));
await reject(publish(bob, second.path, "Do not move", [file.id]));
const visible = await ok(publish(bob, path, "Attached", [file.id]));
assert.equal(
	(await ok(thread(alice, visible.id))).message.attachments[0].id,
	file.id,
);
assert.equal(
	(await family(alice, "/attachments/" + file.id)).headers.get("cache-control"),
	"private, no-store",
);

const resource = origin + "/api/mcp";
async function oauth(identity) {
	const redirectUri = "http://127.0.0.1:39876/callback";
	const registration = await ok(
		request("/api/auth/oauth2/register", {
			method: "POST",
			headers,
			body: JSON.stringify({
				client_name: "ACL smoke",
				redirect_uris: [redirectUri],
				token_endpoint_auth_method: "none",
				grant_types: ["authorization_code", "refresh_token"],
				response_types: ["code"],
				scope: "family:board offline_access",
			}),
		}),
	);
	const verifier = randomBytes(48).toString("base64url");
	const params = new URLSearchParams({
		response_type: "code",
		client_id: registration.client_id,
		redirect_uri: redirectUri,
		scope: "family:board offline_access",
		state: token,
		code_challenge: createHash("sha256").update(verifier).digest("base64url"),
		code_challenge_method: "S256",
		resource,
	});
	const authorize = await request("/api/auth/oauth2/authorize?" + params, {
		headers: { ...headers, cookie: identity.cookie },
		redirect: "manual",
	});
	const target =
		authorize.headers.get("location") || (await authorize.json()).url;
	const consent = new URL(target, origin);
	const approval = await request("/api/auth/oauth2/consent", {
		method: "POST",
		headers: { ...headers, cookie: identity.cookie },
		body: JSON.stringify({
			accept: true,
			oauth_query: consent.search.slice(1),
		}),
		redirect: "manual",
	});
	const done = approval.headers.get("location") || (await approval.json()).url;
	const code = new URL(done, origin).searchParams.get("code");
	assert.ok(code);
	const t = await ok(
		request("/api/auth/oauth2/token", {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				client_id: registration.client_id,
				code,
				code_verifier: verifier,
				redirect_uri: redirectUri,
				resource,
			}),
		}),
	);
	assert.ok(t.access_token);
	return t.access_token;
}
let bobAgent;
const rpc = async (key, method, params) => {
	const r = await request("/api/mcp", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			authorization: "Bearer " + key,
			"mcp-protocol-version": "2025-06-18",
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
	});
	assert.equal(r.status, 200);
	const raw = await r.text();
	return JSON.parse(
		raw.startsWith("event:")
			? raw
					.split("\n")
					.find((line) => line.startsWith("data:"))
					.slice(5)
			: raw,
	);
};
const tool = (key, name, args) =>
	rpc(key, "tools/call", { name, arguments: args });
if (!process.env.PRIVATE_CHANNEL_SMOKE_SKIP_OAUTH) {
	const [memberAgent, eveAgent] = await Promise.all([oauth(bob), oauth(eve)]);
	bobAgent = memberAgent;
	const privateThread = await tool(bobAgent, "read_thread", { id });
	assert.equal(JSON.parse(privateThread.result.content[0].text).message.id, id);
	assert.ok((await tool(eveAgent, "read_thread", { id })).result?.isError);
	assert.ok(
		(await tool(eveAgent, "post_message", { channel: path, text: "denied" }))
			.result?.isError,
	);
	assert.ok(
		(await tool(eveAgent, "react_to_message", { id, emoji: "👍" })).result
			?.isError,
	);
	const agentChannels = await tool(bobAgent, "list_channels", {});
	assert.equal(
		JSON.parse(agentChannels.result.content[0].text).channels.find(
			(c) => c.path === path,
		).canManage,
		false,
	);
	const createTool = (memberIds) =>
		tool(bobAgent, "create_private_channel", {
			name: `Agent private ${token}`,
			memberIds,
		});
	const failed = (r) => r.result?.isError || r.error;

	const tools = await rpc(bobAgent, "tools/list", {});
	assert.ok(tools.result.tools.some((t) => t.name === "open_direct_message"));
	const agentDM = (memberId) =>
		tool(bobAgent, "open_direct_message", { memberId });
	assert.ok(failed(await agentDM(actorId(bob))));
	assert.ok(failed(await agentDM(actorId(alice) + "+codex")));
	assert.ok(failed(await agentDM("family:member:missing-" + token)));
	assert.deepEqual(
		JSON.parse((await agentDM(actorId(alice))).result.content[0].text),
		reverse,
	);
	assert.deepEqual(
		JSON.parse(agentChannels.result.content[0].text).channels.find(
			(c) => c.path === dm.path,
		),
		reverse,
	);
	assert.ok(failed(await tool(eveAgent, "read_thread", { id: directPost.id })));
	const outside = JSON.parse(
		(await tool(eveAgent, "list_channels", {})).result.content[0].text,
	);
	assert.ok(!outside.channels.some((c) => c.path === dm.path));
	assert.ok(
		failed(
			await tool(eveAgent, "post_message", {
				channel: dm.path,
				text: "Denied DM",
			}),
		),
	);
	const started = JSON.parse(
		(await agentDM(actorId(eve))).result.content[0].text,
	);
	assert.equal(started.directMemberId, actorId(eve));
	assert.equal(started.canManage, false);
	assert.equal((await ok(openDM(eve, actorId(bob)))).path, started.path);
	const sent = await tool(bobAgent, "post_message", {
		channel: started.path,
		text: "Assistant DM",
	});
	const directId = JSON.parse(sent.result.content[0].text).id;
	const agentFeed = await tool(eveAgent, "list_threads", {
		channel: started.path,
	});
	assert.equal(
		JSON.parse(agentFeed.result.content[0].text).threads[0].id,
		directId,
	);
	assert.equal(
		JSON.parse(
			(await tool(eveAgent, "read_thread", { id: directId })).result.content[0]
				.text,
		).message.text,
		"Assistant DM",
	);
	await reject(thread(alice, directId));
	console.log(
		"PASS MCP opens, finds, reads and posts to DMs for the connected owner.",
	);

	assert.ok(
		failed(await createTool(["family:member:" + alice.id + "+chatgpt"])),
	);
	assert.ok(failed(await createTool(["family:member:missing-" + token])));
	const creation = await createTool(["family:member:" + alice.id]);
	assert.ok(!failed(creation), JSON.stringify(creation));
	const agentChannel = JSON.parse(creation.result.content[0].text);
	assert.match(agentChannel.path, /^private\/[a-f0-9]{32}$/);
	assert.equal(agentChannel.private, true);
	assert.equal(agentChannel.canManage, false);
	const managePath =
		"/channels?members=" + encodeURIComponent(agentChannel.path);
	const { memberIds } = await ok(family(bob, managePath));
	assert.deepEqual(new Set(memberIds), new Set([alice.id, bob.id]));
	assert.ok((await channels(alice)).find((c) => c.path === agentChannel.path));
	assert.ok(!(await channels(eve)).find((c) => c.path === agentChannel.path));
	assert.ok(
		!JSON.parse(
			(await tool(eveAgent, "list_channels", {})).result.content[0].text,
		).channels.some((c) => c.path === agentChannel.path),
	);
	await reject(family(alice, managePath));
	const posted = await tool(bobAgent, "post_message", {
		channel: agentChannel.path,
		text: "Assistant private channel message",
	});
	assert.ok(!failed(posted), JSON.stringify(posted));
	const { id: postedId } = JSON.parse(posted.result.content[0].text);
	assert.equal((await ok(thread(alice, postedId))).message.id, postedId);
	assert.ok(failed(await tool(eveAgent, "read_thread", { id: postedId })));
	await reject(
		family({ bearerOnly: true, bearer: bobAgent }, "/channels", {
			method: "PATCH",
			body: { path: agentChannel.path, memberIds: [eve.id] },
		}),
		[401, 403, 404],
	);
	const subscribeArgs = (name, args) => ({
		name,
		arguments: args,
		delivery: {
			mode: "webhook",
			url: "https://example.test/callback",
			secret: "whsec_" + randomBytes(32).toString("base64"),
		},
		cursor: null,
	});
	for (const [name, args] of [
		["messageboard.message.posted", { channel: path }],
		["messageboard.reaction.changed", { message_id: id }],
	]) {
		const a = await rpc(
			eveAgent,
			"events/subscribe",
			subscribeArgs(name, args),
		);
		assert.equal(a.error?.code, -32012);
		assert.match(a.error?.message, /Forbidden|arguments are not authorized/i);
	}
}

// Leave Bob's SSE open through revocation. Use a subsequent public post as a FIFO
// sentinel; the stream must carry the public post but neither private occurrence.
const signal = AbortSignal.timeout(16000);
const stream = await family(bob, "/events", {
	extra: { accept: "text/event-stream" },
	signal,
});
assert.equal(stream.status, 200);
const reader = stream.body.getReader();
const decoder = new TextDecoder();
let body = "";
const first = await reader.read();
body += decoder.decode(first.value, { stream: true });
assert.match(body, /event:|^:/);
await ok(update(alice, []));
const after = await ok(publish(alice, path, "After revocation " + token));
const sentinel = await ok(publish(eve, publicPath, "Public SSE sentinel"));
while (!body.includes(`"id":"${sentinel.id}"`)) {
	const next = await reader.read();
	if (next.done) throw Error("SSE ended before public sentinel");
	body += decoder.decode(next.value, { stream: true });
}
await reader.cancel();
assert.ok(!body.includes(`"id":"${after.id}"`));
assert.ok(!body.includes("After revocation " + token));
assert.ok(!(await channels(bob)).some((c) => c.path === path));
await reject(thread(bob, id));
await reject(
	edit(
		bob,
		originalReply.id,
		"Revoked author edit",
		originalReply.revision + 1,
	),
);

await reject(reaction(bob, reply.id));
await reject(family(bob, "/attachments/" + file.id));
if (bobAgent)
	assert.ok((await tool(bobAgent, "read_thread", { id })).result?.isError);
console.log(
	"PASS private channel discovery, direct IDs/replies/tasks/reactions, path nesting, private files, native bearer, and SSE revocation." +
		(bobAgent ? " MCP inheritance also passed." : " OAuth checks skipped."),
);

if (process.env.PRIVATE_CHANNEL_SMOKE_FIXTURE) {
	writeFileSync(
		process.env.PRIVATE_CHANNEL_SMOKE_FIXTURE,
		JSON.stringify({
			privateId: id,
			privateReplyId: reply.id,
			privateTaskId: privateTask.id,
			publicId: publicPost.id,
			privateAttachmentId: file.id,
			path,
			revokedId: bob.id,
			nonmemberId: eve.id,
			ownerId: alice.id,
		}),
		{ mode: 0o600 },
	);
}
