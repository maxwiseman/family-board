"use client";

import { useEffect, useState } from "react";

import { invalidateBoard, setLiveConnected } from "./board-api";

type BoardEvent = {
	type: string;
	payload?: { channel?: string; re?: string | null; id?: string };
	message?: { id?: string; channel?: string; re?: string | null } | null;
};

export type LiveStatus = "connecting" | "live" | "offline";

/**
 * Follows the board's live event stream and reloads exactly what each event touches: the
 * channel's feed, the thread, the task lists, and the channel list for new channels.
 * EventSource reconnects by itself and resumes from the last event it saw.
 */
export function useLiveBoard(privatePaths: string) {
	const [status, setStatus] = useState<LiveStatus>("connecting");

	// The stream snapshots private grants when it opens. Reconnect when the list changes.
	// biome-ignore lint/correctness/useExhaustiveDependencies: privatePaths identifies the server-side scope.
	useEffect(() => {
		const paths = new Set<string>();
		let tasks = false;
		let flush: number | undefined;

		// Batch bursts (a task claim + reply + label) into one round of reloads.
		function schedule() {
			if (flush !== undefined) return;
			flush = window.setTimeout(() => {
				flush = undefined;
				const touched = new Set(paths);
				const touchTasks = tasks;
				paths.clear();
				tasks = false;
				invalidateBoard(
					(path) =>
						touched.has(path) ||
						(touchTasks && path.startsWith("/api/family/tasks")),
				);
			}, 150);
		}

		function handle(event: BoardEvent) {
			const channel = event.message?.channel ?? event.payload?.channel;
			const id = event.message?.id ?? event.payload?.id;
			const root = event.message?.re ?? event.payload?.re ?? id;
			if (channel) {
				const feed = `/api/family/threads?channel=${encodeURIComponent(channel)}`;
				paths.add(feed);
				paths.add(`${feed}&replies=inline`);
			}
			if (root) paths.add(`/api/family/threads/${encodeURIComponent(root)}`);
			if (id && id !== root)
				paths.add(`/api/family/threads/${encodeURIComponent(id)}`);
			if (
				event.type === "channel.created" ||
				(event.type === "message.posted" && !event.message?.re)
			) {
				paths.add("/api/family/channels");
			}
			// Task changes, and any activity in a task thread, can move cards on the board.
			tasks = true;
			schedule();
		}

		const source = new EventSource("/api/family/events");
		source.onopen = () => {
			setLiveConnected(true);
			setStatus("live");
		};
		source.onerror = () => {
			setLiveConnected(false);
			setStatus(
				source.readyState === EventSource.CLOSED ? "offline" : "connecting",
			);
		};
		source.addEventListener("board", (message) => {
			try {
				handle(
					JSON.parse((message as MessageEvent<string>).data) as BoardEvent,
				);
			} catch {
				// Ignore a malformed frame; the next event or poll catches up.
			}
		});

		return () => {
			source.close();
			setLiveConnected(false);
			if (flush !== undefined) window.clearTimeout(flush);
		};
	}, [privatePaths]);

	return status;
}
