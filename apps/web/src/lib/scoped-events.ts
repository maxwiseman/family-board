import { canReadChannel, privateChannelsFor } from "./private-channels";

const encoder = new TextEncoder();

/**
 * The Board SDK freezes a caller's scope when the stream opens. Check private
 * membership again before writing any frame so revocation covers open streams.
 * Never relay the raw Board message body, actor metadata, or enclosed payload.
 */
export function scopedEvents(
	source: ReadableStream<Uint8Array>,
	memberId: string,
	privatePaths: Set<string>,
	modern = false,
) {
	const decoder = new TextDecoder();
	let buffer = "";
	return source.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			start(controller) {
				if (modern)
					controller.enqueue(
						encoder.encode('event: board\ndata: {"type":"invalidate"}\n\n'),
					);
			},
			async transform(chunk, controller) {
				buffer += decoder.decode(chunk, { stream: true });
				if (buffer.length > 512 * 1024)
					throw new Error("Board stream frame too large");
				let boundary = buffer.indexOf("\n\n");
				while (boundary !== -1) {
					const frame = buffer.slice(0, boundary);
					buffer = buffer.slice(boundary + 2);
					boundary = buffer.indexOf("\n\n");
					// A new DM has no Board event until someone posts. On heartbeat, notify
					// the recipient and end the stale stream so it reconnects with access.
					if (frame.startsWith(": ping")) {
						const channels = await privateChannelsFor(memberId);
						if (
							modern &&
							(channels.length !== privatePaths.size ||
								channels.some((c) => !privatePaths.has(c.path)))
						) {
							controller.enqueue(
								encoder.encode('event: board\ndata: {"type":"invalidate"}\n\n'),
							);
							controller.terminate();
							return;
						}
						const added = channels.find(
							(c) => c.directMemberId && !privatePaths.has(c.path),
						);
						if (added) {
							const notice = {
								type: "channel.created",
								payload: { channel: added.path },
							};
							controller.enqueue(
								encoder.encode(
									`event: board\ndata: ${JSON.stringify(notice)}\n\n`,
								),
							);
							controller.terminate();
							return;
						}
					}
					if (frame.startsWith(":")) {
						controller.enqueue(encoder.encode(": keepalive\n\n"));
						continue;
					}
					const lines = frame.split("\n");
					const data = lines
						.filter((line) => line.startsWith("data:"))
						.map((line) => line.slice(5).trimStart())
						.join("\n");
					if (!lines.includes("event: board") || !data) continue;
					let event: {
						type?: unknown;
						message?: { channel?: unknown; id?: unknown; re?: unknown };
						payload?: { channel?: unknown };
					};
					try {
						event = JSON.parse(data);
					} catch {
						continue;
					}
					const channel = event.message?.channel ?? event.payload?.channel;
					if (
						typeof event.type !== "string" ||
						typeof channel !== "string" ||
						!(await canReadChannel(memberId, channel))
					)
						continue;
					const eventId = lines.find((line) =>
						/^id: [a-zA-Z0-9_-]+$/.test(line),
					);
					const message = event.message
						? {
								channel,
								id:
									typeof event.message.id === "string"
										? event.message.id
										: undefined,
								re:
									typeof event.message.re === "string"
										? event.message.re
										: null,
							}
						: undefined;
					controller.enqueue(
						encoder.encode(
							`${eventId ? eventId + "\n" : ""}event: board\ndata: ${JSON.stringify({ type: event.type, payload: { channel }, message })}\n\n`,
						),
					);
				}
			},
		}),
	);
}
