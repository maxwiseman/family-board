import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const env = Object.fromEntries(
  readFileSync(new URL("../apps/web/.env", import.meta.url), "utf-8")
    .trim()
    .split("\n")
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i), line.slice(i + 1)];
    }),
);
const origin = env.BETTER_AUTH_URL;
assert.equal(new URL(origin).hostname, "localhost", "Only run against the isolated local development server");
const headers = { "content-type": "application/json", origin };
const request = (path, options = {}) => fetch(origin + path, options);
const signup = JSON.stringify({
  name: "Smoke Test",
  email: "smoke-" + randomUUID() + "@example.test",
  password: randomUUID() + "a!",
});
const denied = await request("/api/auth/sign-up/email", { method: "POST", headers, body: signup });
assert.equal(denied.status, 403, "sign-up without invitation");
const registered = await request("/api/auth/sign-up/email", {
  method: "POST",
  headers: { ...headers, "x-family-invite": env.FAMILY_INVITE_CODE },
  body: signup,
});
if (!registered.ok)
  throw Error("Signup failed " + registered.status + " " + (await registered.text()));
const cookie = registered.headers
  .getSetCookie()
  .map((s) => s.split(";")[0])
  .join("; ");
assert.ok(cookie, "session issued");
const authHeaders = { ...headers, cookie };
const anonymous = await request("/api/family/channels");
assert.equal(anonymous.status, 401);
const invalidOrigin = await request("/api/family/threads", {
  method: "POST",
  headers: { ...authHeaders, origin: "https://example.test" },
  body: JSON.stringify({ channel: "general", text: "denied" }),
});
assert.equal(invalidOrigin.status, 403);
const channel = "smoke-" + randomUUID().slice(0, 8);
const call = async (path, body) => {
  const response = await request(path, {
    headers: authHeaders,
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw Error(path + " " + response.status + " " + (await response.text()));
  return response.json();
};
const post = await call("/api/family/threads", { channel, text: "Smoke test only" });
assert.ok(post.id);
const thread = await call("/api/family/threads/" + post.id);
assert.equal(thread.message.text, "Smoke test only");
assert.ok(thread.message.author.includes("Smoke"));
const reply = await call("/api/family/threads/" + post.id, { text: "Reply test" });
assert.equal((await call("/api/family/threads/" + post.id)).replies.length, 1);
const reactionPath = (id) => "/api/family/threads/" + id + "/reactions";
for (const [id, emoji, glyph] of [
  [post.id, "thumbs_up", "👍"],
  [reply.id, "heart", "❤️"],
  [post.id, "🧑🏽‍🚀", "🧑🏽‍🚀"],
  [reply.id, "🇺🇸", "🇺🇸"],
  [reply.id, "1️⃣", "1️⃣"],
]) {
  await call(reactionPath(id), { emoji });
  await call(reactionPath(id), { emoji });
  const updated = await call("/api/family/threads/" + post.id);
  const message = [updated.message, ...updated.replies].find((message) => message.id === id);
  assert.deepEqual(message.reactions, [{ kind: emoji, emoji: glyph, mine: true, names: ["Smoke Test"] }]);
  await call(reactionPath(id), { emoji, remove: true });
  const removed = await call("/api/family/threads/" + post.id);
  assert.equal([removed.message, ...removed.replies].find((message) => message.id === id).reactions, undefined);
}
const invalidReaction = await request(reactionPath(post.id), {
  method: "POST", headers: authHeaders, body: JSON.stringify({ emoji: "👍❤️" }),
});
assert.equal(invalidReaction.status, 400, "reject multiple emojis");
const anonymousReaction = await request(reactionPath(post.id), {
  method: "POST", headers, body: JSON.stringify({ emoji: "👍" }),
});
assert.equal(anonymousReaction.status, 401, "require a signed-in reactor");
console.log("PASS: add, deduplicate, display, and remove legacy and Unicode reactions on posts and replies.");
const channels = await call("/api/family/channels");
assert.ok(channels.channels.some((c) => c.path === channel));
assert.equal((await call("/api/family/threads?channel=" + channel)).threads[0].replyCount, 1);
const resource = await request("/.well-known/oauth-protected-resource/api/mcp");
assert.equal(resource.status, 200, "protected resource discovery");
const details = await resource.json();
assert.equal(details.resource, origin + "/api/mcp");
const issuer = new URL(details.authorization_servers[0]);
const metadata = await fetch(
  issuer.origin + "/.well-known/oauth-authorization-server" + issuer.pathname,
);
assert.equal(metadata.status, 200, "OAuth discovery");
const withoutToken = await request("/api/mcp", {
  method: "POST",
  headers,
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
});
assert.equal(withoutToken.status, 401, "MCP requires OAuth");
assert.ok(withoutToken.headers.get("www-authenticate")?.includes("resource_metadata"));
console.log(
  "PASS: invite-only signup, auth gate, origin check, channel, thread, reply, OAuth discovery, and unauthenticated MCP challenge.",
);
const {createHash,randomBytes}=await import("node:crypto");
const meta=await metadata.json();
const redirectUri="http://127.0.0.1:39876/callback";
const registration=await fetch(meta.registration_endpoint,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({client_name:"Family Board smoke test",redirect_uris:[redirectUri],token_endpoint_auth_method:"none",grant_types:["authorization_code","refresh_token"],response_types:["code"],scope:"family:board offline_access"})});
if(!registration.ok) throw Error("OAuth registration "+registration.status+" "+await registration.text());
const client=await registration.json();
const verifier=randomBytes(48).toString("base64url");
const state=randomUUID();
const authURL=new URL(meta.authorization_endpoint);
authURL.search=new URLSearchParams({response_type:"code",client_id:client.client_id,redirect_uri:redirectUri,scope:"family:board offline_access",state,code_challenge:createHash("sha256").update(verifier).digest("base64url"),code_challenge_method:"S256",resource:details.resource});
const authorization=await fetch(authURL,{headers:authHeaders,redirect:"manual"});
const location=authorization.headers.get("location") || (await authorization.json().catch(()=>({}))).url;
if(!location) throw Error("OAuth authorization "+authorization.status+" "+await authorization.text());
const consent=new URL(location,origin);
assert.equal(consent.pathname,"/consent");
const consentPage=await fetch(consent,{headers:authHeaders});
assert.equal(consentPage.status,200);
assert.ok((await consentPage.text()).includes("Connect to Family Board"));
const consentResponse=await request("/api/auth/oauth2/consent",{method:"POST",headers:authHeaders,body:JSON.stringify({accept:true,oauth_query:consent.search.slice(1)}),redirect:"manual"});
let target=consentResponse.headers.get("location");
if(!target){const result=await consentResponse.json();target=result.url||result.redirectURI||result.redirectUri;if(!target)throw Error("Unexpected consent result: "+JSON.stringify(Object.keys(result))+" "+consentResponse.status)}
const callback=new URL(target,origin);assert.equal(callback.searchParams.get("state"),state);
const code=callback.searchParams.get("code");assert.ok(code);
const tokenResponse=await fetch(meta.token_endpoint,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"authorization_code",client_id:client.client_id,code,code_verifier:verifier,redirect_uri:redirectUri,resource:details.resource})});
if(!tokenResponse.ok)throw Error("Token response "+tokenResponse.status+" "+await tokenResponse.text());
const token=await tokenResponse.json();assert.ok(token.access_token);
const toolCall=async(method,params)=>{
 const res=await request("/api/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream",authorization:"Bearer "+token.access_token,"mcp-protocol-version":"2025-06-18"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
 const raw=await res.text();
 if(!res.ok)throw Error("MCP "+method+" "+res.status+" "+raw);
 const json=raw.startsWith("event:")?JSON.parse(raw.split("\n").find(line=>line.startsWith("data:")).slice(5)):JSON.parse(raw);
 if(json.error)throw Error("MCP returned error "+JSON.stringify(json.error));
 return json.result;
};
const init=await toolCall("initialize",{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"family-board-smoke",version:"1"}});
assert.equal(init.serverInfo.name,"family-board");
const tools=await toolCall("tools/list",{});assert.ok(tools.tools.some(t=>t.name==="list_channels"));
const sent=await toolCall("tools/call",{name:"post_message",arguments:{channel,text:"Agent smoke test"}});
assert.ok(sent.content?.[0]?.text);
const listed=await call("/api/family/threads?channel="+channel);assert.ok(listed.threads.some(t=>t.text==="Agent smoke test"&&t.author.includes("Smoke")));
console.log("PASS: OAuth registration, PKCE authorization, consent, token issuance, MCP initialize/tools/list, and real authenticated dot post.");
assert.ok(tools.tools.some(t=>t.name==="react_to_message"));
const actOnReply = async (remove) => {
 const result = await toolCall("tools/call", {
  name: "react_to_message", arguments: { id: reply.id, emoji: "👍", remove },
 });
 assert.equal(Boolean(result.isError), false);
};
await actOnReply(false);
const agentThread = await toolCall("tools/call", { name: "read_thread", arguments: { id: post.id } });
const activeReaction = JSON.parse(agentThread.content[0].text).replies.find(m=>m.id===reply.id).reactions[0];
assert.equal(activeReaction.kind, "thumbs_up");
assert.equal(activeReaction.mine, true);
assert.match(activeReaction.names[0], /via Smoke Test/);
assert.equal((await call("/api/family/threads/"+post.id)).replies.find(m=>m.id===reply.id).reactions[0].mine, false);
await actOnReply(true);
assert.equal((await call("/api/family/threads/"+post.id)).replies.find(m=>m.id===reply.id).reactions, undefined);
console.log("PASS: quiet MCP reaction add/remove and reactor attribution distinct from the owner.");


// Legacy initialize and the modern discover protocol both advertise the event catalog.
assert.ok(init.capabilities.events, "Legacy MCP events capability");
const events=await toolCall("events/list",{});
assert.ok(events.events.some(e=>e.name==="messageboard.message.posted"&&e.delivery.includes("webhook")));
const discover = await request("/api/mcp", {
 method:"POST",
 headers:{"content-type":"application/json",accept:"application/json, text/event-stream",authorization:"Bearer "+token.access_token,"mcp-protocol-version":"2026-07-28","mcp-method":"server/discover"},
 body:JSON.stringify({jsonrpc:"2.0",id:2,method:"server/discover",params:{_meta:{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{},"io.modelcontextprotocol/clientInfo":{name:"family-board-smoke",version:"1"}}}})
});
const discoverBody=await discover.text();
assert.equal(discover.status,200,discoverBody);
const d=JSON.parse(discoverBody);
assert.ok(d.result?.capabilities?.events,"Modern discovery advertises events");
const reactionEvent = events.events.find(e => e.name === "messageboard.reaction.changed");
assert.ok(reactionEvent?.delivery.includes("webhook"));
assert.deepEqual(reactionEvent.inputSchema.required, ["message_id"]);
assert.equal(reactionEvent.inputSchema.additionalProperties, false);
const rejectedSubscription = async (name, args) => {
const rejectCallback=await request("/api/mcp",{
 method:"POST",
 headers:{"content-type":"application/json",accept:"application/json, text/event-stream",authorization:"Bearer "+token.access_token,"mcp-protocol-version":"2025-06-18"},
 body:JSON.stringify({jsonrpc:"2.0",id:3,method:"events/subscribe",params:{
 name,arguments:args,delivery:{mode:"webhook",url:"https://example.test/callback",secret:"whsec_"+randomBytes(32).toString("base64")},cursor:null}})
});
const rejectedRaw=await rejectCallback.text();
const rejected=rejectedRaw.startsWith("event:")?JSON.parse(rejectedRaw.split("\n").find(line=>line.startsWith("data:")).slice(5)):JSON.parse(rejectedRaw);
return rejected.error?.code;
};
assert.equal(await rejectedSubscription("messageboard.message.posted", {channel}), -32012);
assert.equal(await rejectedSubscription(reactionEvent.name, {}), -32602, "A poll message is required");
assert.equal(await rejectedSubscription(reactionEvent.name, {channel}), -32602, "No board-wide or channel-wide reaction subscriptions");
assert.equal(await rejectedSubscription(reactionEvent.name, {message_id: reply.id}), -32012, "A valid filter still requires an approved receiver");
console.log("PASS: legacy and modern event discovery, event schema, and strict callback rejection.");


// Web, iOS, and Rune all use the same reaction route. Native clients use a bearer session.
const signIn = await request("/api/auth/sign-in/email", {
  method: "POST", headers, body: signup,
});
assert.equal(signIn.status, 200);
const nativeToken = signIn.headers.get("set-auth-token");
assert.ok(nativeToken, "native sign-in returns a bearer session");
const runNative = async (id, emoji, remove = false) => {
  const response = await request(reactionPath(id), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + nativeToken },
    body: JSON.stringify({emoji, remove}),
  });
  assert.equal(response.status, 200);
};
const readChanges = async (after) => JSON.parse((await toolCall("tools/call", {
  name: "check_changes", arguments: { channel, after },
})).content[0].text);
const cursor = (await readChanges()).cursor;
await runNative(reply.id, "🧑🏽‍🚀");
await runNative(post.id, "👍");
await runNative(reply.id, "🧑🏽‍🚀", true);
const actualEvents = (await readChanges(cursor)).events.filter(e => e.type.startsWith("reaction."));
assert.deepEqual(actualEvents.map(e => [e.type, e.message.id, e.message.re]), [
  ["reaction.added", reply.id, post.id],
  ["reaction.added", post.id, null],
  ["reaction.removed", reply.id, post.id],
]);
assert.ok(actualEvents.every(e => e.payload.by.actor === actualEvents[0].payload.by.actor));
await runNative(post.id, "👍", true);
if (process.env.REACTION_EVENTS_FIXTURE) {
  writeFileSync(process.env.REACTION_EVENTS_FIXTURE, JSON.stringify(actualEvents), { mode: 0o600 });
}
console.log("PASS: native bearer reaction writes generate the expected Board events for roots and replies.");

// Editing is text-only, attributed to the exact writing principal/profile, and revision safe.
assert.ok(tools.tools.some(t => t.name === "edit_message"));
const editPath = (id) => "/api/family/threads/" + id;
const edit = (id, text, revision, config = {}) => request(editPath(id), {
  method: "PATCH",
  headers: config.headers ?? authHeaders,
  body: JSON.stringify({ text, revision }),
});
const view = async (id) => (await call(editPath(id))).message;
const rootBefore = await view(post.id);
assert.equal(rootBefore.canEdit, true);
assert.ok(rootBefore.revision > 0);
assert.equal((await edit(post.id, "   ", rootBefore.revision)).status, 400);
assert.equal((await edit(post.id, "unauthenticated", rootBefore.revision, {headers})).status, 401);
assert.equal((await edit(post.id, "invalid origin", rootBefore.revision, {
  headers: {...authHeaders, origin: "https://example.test"},
})).status, 403);
const editCursor = (await readChanges()).cursor;
assert.equal((await edit(post.id, "Smoke root edited", rootBefore.revision)).status, 200);
assert.equal((await edit(post.id, "stale", rootBefore.revision)).status, 409);
const rootAfter = await view(post.id);
assert.equal(rootAfter.text, "Smoke root edited");
assert.equal(rootAfter.author, rootBefore.author);
assert.notEqual(rootAfter.revision, rootBefore.revision);
assert.ok(rootAfter.editedAt);
const replyBefore = (await call(editPath(post.id))).replies.find(m => m.id === reply.id);
await runNative(reply.id, "heart");
assert.equal((await edit(reply.id, "Native reply edited", replyBefore.revision, {
  headers: {"content-type": "application/json", authorization: "Bearer " + nativeToken},
})).status, 200);
const replyAfter = (await call(editPath(post.id))).replies.find(m => m.id === reply.id);
assert.equal(replyAfter.text, "Native reply edited");
assert.ok(replyAfter.editedAt);
assert.equal(replyAfter.reactions[0].kind, "heart");
assert.equal((await edit(reply.id, replyAfter.text, replyAfter.revision)).status, 200);
assert.equal((await call(editPath(post.id))).replies[0].revision, replyAfter.revision);
const agentEditId = JSON.parse(sent.content[0].text).id;
assert.equal((await view(agentEditId)).canEdit, undefined);
const readAsAgent = async (id) => JSON.parse((await toolCall("tools/call", {
  name: "read_thread", arguments: { id },
})).content[0].text).message;
const agentBefore = await readAsAgent(agentEditId);
assert.equal(agentBefore.canEdit, true);
assert.equal((await readAsAgent(post.id)).canEdit, undefined);
assert.equal((await edit(agentEditId, "human editing as agent", agentBefore.revision)).status, 403);
const agentEdit = (id, text, revision) => toolCall("tools/call", {
  name: "edit_message", arguments: { id, text, revision },
});
assert.ok((await agentEdit(post.id, "agent editing as human", rootAfter.revision)).isError);
assert.equal(Boolean((await agentEdit(agentEditId, "Agent edited", agentBefore.revision)).isError), false);
assert.equal((await view(agentEditId)).text, "Agent edited");
const edits = (await readChanges(editCursor)).events.filter(e => e.type === "message.edited");
assert.deepEqual(edits.map(e => [e.message.id, e.message.re, e.message.channel]), [
  [post.id, null, channel],
  [reply.id, post.id, channel],
  [agentEditId, null, channel],
]);
await runNative(reply.id, "heart", true);
console.log("PASS: author-only web, native, and MCP edits, stale revisions, preserved replies/reactions, and live edit routing.");

// Avatar crop is display-only: it applies to every existing post by this actor.
// Toggling it cannot accidentally clear or re-encode an existing image.
const pictureTool = (args) => toolCall("tools/call", {name: "set_profile_picture", arguments: args});
const tinyPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jda0AAAAASUVORK5CYII=";
const agentPost = JSON.parse(sent.content[0].text).id;
const getAgent = async () => (await call("/api/family/agents")).agents.find(a => a.clientId === client.client_id);
const updatePicture = (agent, changes) => request("/api/family/agents/profile", {
  method: "PUT",
  headers: authHeaders,
  body: JSON.stringify({profile: agent.profile, ...changes}),
});
assert.equal((await pictureTool({image_base64: tinyPng})).isError, undefined);
assert.equal((await getAgent()).avatarCrop, true, "existing default remains circular");
assert.equal((await call("/api/family/threads/" + agentPost)).message.avatarCrop, undefined);
assert.equal((await pictureTool({avatar_crop: false})).isError, undefined);
const uncroppedAgent = await getAgent();
assert.equal(uncroppedAgent.avatarCrop, false);
assert.equal((await call("/api/family/threads/" + agentPost)).message.avatarCrop, false);
assert.ok((await call("/api/family/people")).people.some(p => p.avatar === uncroppedAgent.avatar && p.avatarCrop === false));
assert.equal((await call("/api/family/threads/" + post.id)).message.avatarCrop, undefined, "human avatars are unchanged");
const imageResult = await request(uncroppedAgent.avatar, {headers: authHeaders});
assert.equal(imageResult.status, 200);
assert.deepEqual(Buffer.from(await imageResult.arrayBuffer()), Buffer.from(tinyPng, "base64"));
assert.equal((await updatePicture(uncroppedAgent, {avatarCrop: "false"})).status, 400);
assert.equal((await updatePicture(uncroppedAgent, {avatarCrop: true})).status, 200);
assert.equal((await getAgent()).avatarCrop, true);
assert.equal((await call("/api/family/threads/" + agentPost)).message.avatarCrop, undefined);
await pictureTool({});
assert.equal((await getAgent()).avatar, null, "legacy remove-with-no-image still works");
console.log("PASS: avatar crop updates preserve image bytes, apply to existing posts and mentions, and leave human avatars unchanged.");
