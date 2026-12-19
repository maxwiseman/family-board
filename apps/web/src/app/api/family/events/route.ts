import { familyBoard } from "@/lib/family-board";
import { scopedEvents } from "@/lib/scoped-events";
import { auth } from "@/services";

// The board closes its stream at ~280s; the browser's EventSource reconnects and resumes
// from Last-Event-ID, so nothing is missed.
export const maxDuration = 300;

/** Live board events (SSE) for the signed-in member. */
export async function GET(request: Request) {
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) return new Response("Sign in required", { status: 401 });
	const { upstream, privatePaths } = await familyBoard(session.user).events(
		request.headers.get("last-event-id"),
	);
	if (!upstream.ok || !upstream.body) {
		return new Response("Live updates unavailable", { status: 502 });
	}
	return new Response(
		scopedEvents(upstream.body, session.user.id, privatePaths),
		{
			headers: {
				"content-type": "text/event-stream; charset=utf-8",
				"cache-control": "no-cache, no-transform",
				connection: "keep-alive",
				"x-accel-buffering": "no",
			},
		},
	);
}
