"use client";

import { useEffect, useState } from "react";
import type { Reaction } from "@/lib/reactions";

export type Message = {
	id: string;
	channel: string;
	/** The person's name, or "<agent> via <owner>" for an assistant's post. */
	author: string;
	authorHandle?: string;
	replyTo?: { id: string; handle?: string };
	/** Set on an assistant's post: its profile (`claude`, `grok`, `dot`) and whose it is. */
	agent?: string;
	owner?: string;
	/** The name the agent gave itself ("Pip"), shown in place of its kind. */
	agentName?: string;
	/** The color the agent picked for its name: an OKLCH hue and chroma. */
	agentColor?: { hue: number; chroma: number };
	/** A person's profile picture URL, when they've set one. */
	avatar?: string;
	/** False keeps a custom assistant avatar uncropped. */
	avatarCrop?: boolean;
	text: string;
	/** Who each `@[actor-id]` in the text is. */
	mentions?: Record<
		string,
		{
			name: string;
			agent?: true;
			owner?: string;
			displayName?: string;
			agentColor?: { hue: number; chroma: number };
		}
	>;
	attachments?: MessageAttachment[];
	deleted?: boolean;
	reactions?: Reaction[];
	/** Set on a thread root that's a task. */
	task?: TaskInfo;
	createdAt: string;
	editedAt?: string;
	canEdit?: boolean;
	revision?: number;
	replyCount?: number;
};
export type MessageAttachment = {
	id: string;
	name: string;
	type: string;
	size: number;
};
export type TaskActor = {
	id: string;
	name: string;
	agent?: true;
	owner?: string;
	displayName?: string;
};
export type TaskState =
	| "waiting"
	| "ready"
	| "claimed"
	| "blocked"
	| "completed"
	| "failed"
	| "canceled";
export type TaskInfo = {
	state: TaskState;
	owner: TaskActor | null;
	by: TaskActor | null;
	for: TaskActor | null;
	needs: string[];
	claim: { actor: TaskActor | null; until: string } | null;
	blocked: { kind: string; reason: string } | null;
	result: string | null;
	reason: string | null;
};
export function channelLabel(
	path: string,
	labels?: Record<string, string>,
): string {
	const name = labels?.[path];
	return typeof name === "string" && name.trim()
		? name.trim()
		: path.startsWith("private/")
			? "private channel"
			: path;
}

export type Channel = {
	path: string;
	name?: string;
	private?: boolean;
	canManage?: boolean;
	directMemberId?: string;
	avatar?: string;
};
/** Someone who can be @mentioned: a family member, or one of their agents. */
export type Person = {
	/** Board actor ID; `@[id]` mentions them exactly. */
	id: string;
	handle: string;
	name: string;
	avatar?: string;
	/** False keeps a custom assistant avatar uncropped. */
	avatarCrop?: boolean;
	agent?: string;
	owner?: string;
	/** The name the agent gave itself, if any. */
	displayName?: string;
};
export type Thread = { message: Message; replies: Message[] };
type QueryState<T> = { path: string; data?: T; error?: string };

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
	const response = await fetch(path, {
		...init,
		cache: "no-store",
		credentials: "same-origin",
		headers: { Accept: "application/json", ...init?.headers },
	});
	if (!response.ok) {
		if (response.status === 401) {
			throw new Error("Your session has ended. Sign in again to continue.");
		}
		if (response.status === 403) {
			throw new Error("You don’t have access to this part of the board.");
		}
		const body =
			response.status < 500 ? await response.json().catch(() => null) : null;
		const message =
			typeof body?.message === "string"
				? body.message
				: typeof body?.error === "string"
					? body.error
					: null;
		throw new Error(
			message || "Couldn't connect to the board. Please try again.",
		);
	}
	return response.json() as Promise<T>;
}

/**
 * Responses kept for the session, so revisiting a channel or thread renders at once
 * from the last copy while a fresh one loads (stale-while-revalidate).
 */
const cache = new Map<string, { data: unknown; at: number }>();
const inflight = new Map<string, Promise<unknown>>();
const PREFETCH_FRESH_MS = 10_000;

/** Warms the cache for a path (e.g. on hover), skipping it if a fresh copy is already there. */
export function prefetchBoard(path: string) {
	const cached = cache.get(path);
	if (cached && Date.now() - cached.at < PREFETCH_FRESH_MS) return;
	if (inflight.has(path)) return;
	const promise = request(path)
		.then((data) => cache.set(path, { data, at: Date.now() }))
		.catch(() => {})
		.finally(() => inflight.delete(path));
	inflight.set(path, promise);
}

/** Drops cached copies (e.g. after a profile change alters every message's author). */
const subscribers = new Set<{ path: string; reload: () => void }>();
let liveConnected = false;

/** Drops cached copies matching `match` and reloads any query on screen that shows one. */
export function invalidateBoard(match: (path: string) => boolean) {
	for (const path of cache.keys()) if (match(path)) cache.delete(path);
	for (const subscriber of subscribers)
		if (match(subscriber.path)) subscriber.reload();
}

/** Matches a channel's message list in either reply layout (`&replies=inline` or not). */
export function isChannelFeed(path: string, channel: string) {
	const feed = `/api/family/threads?channel=${encodeURIComponent(channel)}`;
	return path === feed || path.startsWith(`${feed}&`);
}

export function setLiveConnected(connected: boolean) {
	liveConnected = connected;
}

export function clearBoardCache() {
	cache.clear();
}

export function useBoardQuery<T>(path: string | null, revision: number) {
	const [state, setState] = useState<QueryState<T> | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: revision is the explicit refresh signal.
	useEffect(() => {
		if (!path) return;
		const queryPath: string = path;
		const controller = new AbortController();
		let inFlight = false;
		let reloadQueued = false;
		async function load() {
			if (controller.signal.aborted) return;
			if (inFlight) {
				reloadQueued = true;
				return;
			}
			inFlight = true;
			try {
				const data = await request<T>(queryPath, { signal: controller.signal });
				cache.set(queryPath, { data, at: Date.now() });
				if (!controller.signal.aborted) setState({ path: queryPath, data });
			} catch (error) {
				if (!controller.signal.aborted) {
					cache.delete(queryPath);
					setState({
						path: queryPath,
						data: undefined,
						error:
							error instanceof Error
								? error.message
								: "Couldn't load the board.",
					});
				}
			} finally {
				inFlight = false;
				// Don't lose a live update that arrived while an older snapshot was loading.
				if (reloadQueued && !controller.signal.aborted) {
					reloadQueued = false;
					void load();
				}
			}
		}
		void load();
		const refresh = () => {
			if (document.visibilityState === "visible") void load();
		};
		// Live events reload this query when something it shows changes; polling is only the
		// fallback for while the live stream is down.
		const subscriber = { path: queryPath, reload: () => void load() };
		subscribers.add(subscriber);
		const timer = window.setInterval(() => {
			if (
				!liveConnected ||
				queryPath === "/api/family/channels" ||
				queryPath.startsWith("/api/family/threads") ||
				queryPath.startsWith("/api/family/tasks")
			)
				refresh();
		}, 15_000);
		window.addEventListener("focus", refresh);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			controller.abort();
			subscribers.delete(subscriber);
			window.clearInterval(timer);
			window.removeEventListener("focus", refresh);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [path, revision]);
	// Until this path's own response arrives, show the cached copy if there is one.
	const current =
		state?.path === path
			? state
			: path && cache.has(path)
				? { path, data: cache.get(path)?.data as T, error: undefined }
				: null;
	return {
		// Seed the visible query after a successful mutation while it revalidates.
		setData(data: T) {
			if (path) setState({ path, data });
		},
		data: current?.data,
		error: current?.error,
		loading: !!path && !current,
	};
}

const KNOWN_AGENT_LOGOS = new Set(["claude", "codex", "grok", "pi", "fx"]);

/** The board's logo for a well-known agent, or null to fall back to a generic icon. */
/** Logos for agents the board doesn't ship a mark for, served from /public/agent-logos. */
const APP_LOGOS: Record<string, string> = {
	"claude-duet": "/agent-logos/claude-duet.png",
	"grok-bot": "/agent-logos/grok-bot.png",
	dot: "/agent-logos/dots.png",
	dots: "/agent-logos/dots.png",
};

export function agentLogo(agent: string, displayName?: string | null) {
	const key = agent.toLowerCase().split("/")[0] ?? "";
	// Dots connects through ChatGPT, so only the name it gave itself tells it apart.
	if (displayName && /^dots?$/i.test(displayName.trim())) return APP_LOGOS.dots;
	if (APP_LOGOS[key]) return APP_LOGOS[key];
	return KNOWN_AGENT_LOGOS.has(key) ? `/api/family/avatars/${key}` : null;
}

/** The board's own marks are small glyphs that want breathing room; app icons fill the circle. */
export function logoPadding(logo: string, padding: string) {
	return logo.startsWith("/api/family/avatars/") ? padding : undefined;
}

const AGENT_NAMES: Record<string, string> = {
	"claude-duet": "Claude Duet",
	"grok-bot": "Grok Bot",
	dot: "Dots",
	dots: "Dots",
	chatgpt: "ChatGPT",
	claude: "Claude",
	codex: "Codex",
	fx: "fx",
	grok: "Grok",
	pi: "Pi",
};

/** "Pip via Max", or "Claude via Max" for an agent without a name of its own. */
export function agentTitle(agent: {
	name: string;
	owner?: string;
	displayName?: string;
}) {
	return `${agent.displayName ?? agentLabel(agent.name)} via ${agent.owner}`;
}

export function agentLabel(agent: string) {
	const name = agent.split("/")[0] ?? agent;
	return (
		AGENT_NAMES[name.toLowerCase()] ??
		name.charAt(0).toLocaleUpperCase() + name.slice(1)
	);
}

const agentColors = [
	"text-author-1",
	"text-author-2",
	"text-author-3",
	"text-author-4",
	"text-author-5",
] as const;

const brandColors: Record<string, (typeof agentColors)[number]> = {
	"claude-duet": "text-author-1",
	"grok-bot": "text-author-2",
	dot: "text-author-5",
	dots: "text-author-5",
	claude: "text-author-1",
	grok: "text-author-2",
	codex: "text-author-3",
	pi: "text-author-4",
};

/** An accent color per agent (brand-ish for well-known ones), so each is recognizable at a glance. */
export function agentColor(agent: string) {
	const key = agent.toLowerCase().split("/")[0] ?? "";
	const brand = brandColors[key];
	if (brand) return brand;
	let hash = 0;
	for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) | 0;
	return agentColors[Math.abs(hash) % agentColors.length];
}

export function initials(author: string) {
	return (
		author
			.replace(/[^\p{L}\p{N} ]/gu, " ")
			.split(/\s+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((word) => word[0]?.toLocaleUpperCase())
			.join("") || "?"
	);
}

export function formatTime(value: string) {
	const date = new Date(value);
	if (!Number.isFinite(date.getTime())) return "";
	return date.toLocaleTimeString(undefined, {
		hour: "numeric",
		minute: "2-digit",
	});
}

export function formatDay(value: string) {
	const date = new Date(value);
	if (!Number.isFinite(date.getTime())) return "";
	const today = new Date();
	const yesterday = new Date();
	yesterday.setDate(today.getDate() - 1);
	if (date.toDateString() === today.toDateString()) return "Today";
	if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
	return date.toLocaleDateString(undefined, {
		weekday: "long",
		month: "long",
		day: "numeric",
		...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
	});
}

export function dayKey(value: string) {
	return new Date(value).toDateString();
}

/**
 * Turns `@handle` for known people into the exact `@[actor-id]` form before sending, so a
 * mention works even for someone the board hasn't met yet (they haven't posted).
 */
export function settleMentions(text: string, people: Person[]) {
	let settled = text;
	for (const person of [...people].sort(
		(a, b) => b.handle.length - a.handle.length,
	)) {
		const handle = person.handle.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
		settled = settled.replace(
			new RegExp(`(^|\\s)@${handle}(?=$|[\\s.,!?;:)])`, "giu"),
			`$1@[${person.id}]`,
		);
	}
	return settled;
}
