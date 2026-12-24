"use client";

import { useEffect, useState } from "react";
import { invalidateBoard } from "./board-api";

export type LiveStatus = "connecting" | "live" | "offline";

export function useLiveBoard() {
	const [status, setStatus] = useState<LiveStatus>("connecting");
	useEffect(() => {
		let source: EventSource | undefined;
		let flush: number | undefined;
		let retry: number | undefined;
		let delay = 1000;

		function stop() {
			source?.close();
			source = undefined;
			window.clearTimeout(retry);
			window.clearTimeout(flush);
			flush = undefined;
		}

		function start() {
			if (source || document.hidden || !navigator.onLine) return;
			window.clearTimeout(retry);
			setStatus("connecting");
			const current = new EventSource("/api/family/events?push=2");
			source = current;
			current.onopen = () => {
				if (current !== source) return;
				delay = 1000;
				setStatus("live");
			};
			current.onerror = () => {
				if (current !== source) return;
				setStatus("offline");
				// Normal stream rotation preserves Last-Event-ID automatically.
				if (current.readyState === EventSource.CLOSED) {
					source = undefined;
					retry = window.setTimeout(start, delay);
					delay = Math.min(60000, delay * 2);
				}
			};
			current.addEventListener("board", () => {
				if (current !== source || flush !== undefined) return;
				flush = window.setTimeout(() => {
					flush = undefined;
					if (!document.hidden) invalidateBoard(() => true);
				}, 150);
			});
		}
		function visibility() {
			if (document.hidden) stop();
			else start();
		}
		start();
		document.addEventListener("visibilitychange", visibility);
		window.addEventListener("pagehide", stop);
		window.addEventListener("pageshow", start);
		window.addEventListener("offline", stop);
		window.addEventListener("online", start);
		return () => {
			stop();
			document.removeEventListener("visibilitychange", visibility);
			window.removeEventListener("pagehide", stop);
			window.removeEventListener("pageshow", start);
			window.removeEventListener("offline", stop);
			window.removeEventListener("online", start);
		};
	}, []);
	return status;
}
