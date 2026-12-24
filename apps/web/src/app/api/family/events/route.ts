import { ENV } from "@/env.server";
import { familyBoard } from "@/lib/family-board";
import { canReadChannel, privateChannelsFor } from "@/lib/private-channels";
import { follow, positionToken, pushURL, resume, topicFor } from "@/lib/push";
import { scopedEvents } from "@/lib/scoped-events";
import { auth } from "@/services";

export const maxDuration = 300;
const headers = {
	"content-type": "text/event-stream; charset=utf-8",
	"cache-control": "private, no-store, no-transform",
	"x-accel-buffering": "no",
};
const encoder = new TextEncoder();

export async function GET(request: Request) {
	const url = pushURL();
	const modern = new URL(request.url).searchParams.get("push") === "2";
	const authenticate = () =>
		auth.api.getSession({
			headers: request.headers,
			query: { disableCookieCache: true },
		});
	const last = request.headers.get("last-event-id");
	// Compatibility for unconfigured development and explicit rollback.
	if (!url) {
		const session = await authenticate();
		if (!session) return new Response(null, { status: 401 });
		const { upstream, privatePaths } = await familyBoard(session.user).events(
			last?.includes(".") ? null : last,
		);
		if (!upstream.ok || !upstream.body)
			return new Response(null, { status: 502 });
		return new Response(
			scopedEvents(upstream.body, session.user.id, privatePaths, modern),
			{ headers },
		);
	}

	const secret = ENV.BETTER_AUTH_SECRET;
	const credential =
		request.headers.get("authorization") || request.headers.get("cookie");
	const binding = credential ? JSON.stringify([modern, credential]) : "";
	const prior = resume(secret, binding, last);
	const initial = prior ? null : await authenticate();
	const topic = prior?.topic ?? (initial && topicFor(secret, initial.user.id));
	if (!topic) return new Response(null, { status: 401 });
	let after = prior?.after;
	let seen = prior?.revision;
	let direct: Set<string> | undefined;
	const abort = new AbortController();
	let cancelled = false;
	const signal = AbortSignal.any([
		abort.signal,
		request.signal,
		AbortSignal.timeout(275000),
	]);
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			const send = (frame: string) => {
				if (!signal.aborted) controller.enqueue(encoder.encode(frame + "\n\n"));
			};
			const ping = setInterval(() => send(": keepalive"), 15000);
			send(": connected");
			const run = async (revision: string) => {
				if (seen === revision) return;
				const session = seen === undefined ? initial : await authenticate();
				if (!session || topicFor(secret, session.user.id) !== topic) {
					abort.abort();
					return;
				}
				const member = session.user;
				if (!modern) {
					const page = await familyBoard(member).eventPage(after);
					for (const e of page.events) {
						const m = e.message;
						const channel =
							m?.channel ??
							("channel" in e.payload ? e.payload.channel : undefined);
						if (
							typeof channel !== "string" ||
							!(await canReadChannel(member.id, channel))
						)
							continue;
						send(
							"event: board\ndata: " +
								JSON.stringify({
									type: e.type,
									payload: { channel },
									message: m ? { channel, id: m.id, re: m.re } : undefined,
								}),
						);
					}
					after = page.cursor;
					const paths = (await privateChannelsFor(member.id))
						.filter((c) => c.directMemberId)
						.map((c) => c.path);
					const added = direct && paths.find((path) => !direct?.has(path));
					direct = new Set(paths);
					if (seen !== undefined) {
						// Preserve old clients' empty-DM notice and scope restart.
						send(
							"event: board\ndata: " +
								JSON.stringify({
									type: "channel.created",
									payload: added ? { channel: added } : undefined,
								}),
						);
						if (added) {
							abort.abort();
							return;
						}
					}
				}
				const id = positionToken(secret, binding, {
					topic,
					revision,
					expires: session.session.expiresAt.getTime(),
					after,
				});
				send(
					"id: " +
						id +
						"\nevent: " +
						(modern
							? 'board\ndata: {"type":"invalidate"}'
							: "cursor\ndata: cursor-only"),
				);
				seen = revision;
			};
			void follow(url, topic, signal, run)
				.catch(() => {
					if (!signal.aborted) console.error("Live subscription interrupted");
				})
				.finally(() => {
					clearInterval(ping);
					if (!cancelled) controller.close();
				});
		},
		cancel() {
			cancelled = true;
			abort.abort();
		},
	});
	return new Response(body, { headers });
}
