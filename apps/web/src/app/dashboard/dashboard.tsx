"use client";

import { Button } from "@family-board/ui/components/button";
import {
	ArrowLeft,
	ArrowUp,
	Check,
	ChevronRight,
	CircleAlert,
	Copy,
	Hash,
	House,
	Link2,
	Loader2,
	MessageCircle,
	Plus,
	RefreshCw,
	Search,
	Settings,
	ShieldCheck,
	X,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";

import type { authClient } from "@/lib/auth-client";

type Message = {
	id: string;
	channel: string;
	author: string;
	text: string;
	createdAt: string;
	replyCount?: number;
};
type Channel = { path: string };
type Thread = { message: Message; replies: Message[] };
type QueryState<T> = { path: string; data?: T; error?: string };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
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

function useBoardQuery<T>(path: string | null, revision: number) {
	const [state, setState] = useState<QueryState<T> | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: revision is the explicit refresh signal.
	useEffect(() => {
		if (!path) return;
		const queryPath: string = path;
		const controller = new AbortController();
		let inFlight = false;
		async function load() {
			if (inFlight || controller.signal.aborted) return;
			inFlight = true;
			try {
				const data = await request<T>(queryPath, { signal: controller.signal });
				if (!controller.signal.aborted) setState({ path: queryPath, data });
			} catch (error) {
				if (!controller.signal.aborted) {
					setState((previous) => ({
						path: queryPath,
						...(previous?.path === queryPath ? { data: previous.data } : {}),
						error:
							error instanceof Error
								? error.message
								: "Couldn't load the board.",
					}));
				}
			} finally {
				inFlight = false;
			}
		}
		void load();
		const refresh = () => {
			if (document.visibilityState === "visible") void load();
		};
		const timer = window.setInterval(refresh, 15_000);
		window.addEventListener("focus", refresh);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			controller.abort();
			window.clearInterval(timer);
			window.removeEventListener("focus", refresh);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, [path, revision]);
	const current = state?.path === path ? state : null;
	return {
		data: current?.data,
		error: current?.error,
		loading: !!path && !current,
	};
}

function displayName(author: string) {
	return author.includes("/") ? author.split("/").join(" / ") : author;
}

function initials(author: string) {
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

function timestamp(value: string, detailed = false) {
	const date = new Date(value);
	if (!Number.isFinite(date.getTime())) return "";
	const now = new Date();
	const today = date.toDateString() === now.toDateString();
	if (detailed)
		return date.toLocaleString(undefined, {
			month: "short",
			day: "numeric",
			hour: "numeric",
			minute: "2-digit",
		});
	return today
		? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
		: date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function Avatar({
	author,
	large = false,
}: {
	author: string;
	large?: boolean;
}) {
	const palette =
		Array.from(author).reduce((sum, c) => sum + c.charCodeAt(0), 0) % 5;
	return (
		<span
			aria-hidden="true"
			className="fb-avatar"
			data-tint={palette}
			data-large={large}
		>
			{initials(author)}
		</span>
	);
}

function Empty({
	icon,
	title,
	description,
	action,
}: {
	icon: React.ReactNode;
	title: string;
	description: string;
	action?: React.ReactNode;
}) {
	return (
		<div className="fb-empty">
			<span className="fb-empty-icon">{icon}</span>
			<h3>{title}</h3>
			<p>{description}</p>
			{action}
		</div>
	);
}

function ErrorNotice({
	error,
	onRetry,
}: {
	error: string;
	onRetry: () => void;
}) {
	return (
		<div className="fb-error" role="alert">
			<CircleAlert size={17} />
			<div>
				<strong>Something went wrong</strong>
				<p>{error}</p>
			</div>
			<button type="button" onClick={onRetry}>
				Retry
			</button>
		</div>
	);
}

function Loading() {
	return (
		<div className="fb-loading" role="status">
			<Loader2 className="animate-spin" size={18} /> Loading…
		</div>
	);
}

function ThreadRow({
	message,
	selected,
	onClick,
}: {
	message: Message;
	selected: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			className="fb-thread-row"
			data-selected={selected}
			onClick={onClick}
			aria-current={selected ? "true" : undefined}
		>
			<Avatar author={message.author} />
			<div className="fb-thread-copy">
				<div className="fb-thread-meta">
					<strong>{displayName(message.author)}</strong>
					<time dateTime={message.createdAt}>
						{timestamp(message.createdAt)}
					</time>
				</div>
				<p>{message.text || "Message"}</p>
				{typeof message.replyCount === "number" && (
					<span className="fb-reply-count">
						<MessageCircle size={13} />
						{message.replyCount === 1
							? "1 reply"
							: `${message.replyCount} replies`}
					</span>
				)}
			</div>
		</button>
	);
}

function MessageCard({
	message,
	root = false,
}: {
	message: Message;
	root?: boolean;
}) {
	return (
		<article className={root ? "fb-message fb-message-root" : "fb-message"}>
			<Avatar author={message.author} large={root} />
			<div className="fb-message-content">
				<div className="fb-message-meta">
					<strong>{displayName(message.author)}</strong>
					<time dateTime={message.createdAt}>
						{timestamp(message.createdAt, true)}
					</time>
				</div>
				<p className="fb-message-text">{message.text}</p>
			</div>
		</article>
	);
}

function Composer({
	thread,
	channel,
	pending,
	error,
	onPost,
	onCancel,
}: {
	thread: boolean;
	channel: string;
	pending: boolean;
	error?: string;
	onPost: (text: string) => Promise<boolean>;
	onCancel?: () => void;
}) {
	const [text, setText] = useState("");
	const textarea = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		if (!thread) textarea.current?.focus();
	}, [thread]);
	async function submit(event: FormEvent) {
		event.preventDefault();
		if (!text.trim() || pending) return;
		if (await onPost(text.trim())) setText("");
	}
	return (
		<form
			className={
				thread ? "fb-compose fb-compose-reply" : "fb-compose fb-compose-new"
			}
			onSubmit={submit}
		>
			<label htmlFor={thread ? "reply-text" : "post-text"}>
				{thread ? "Reply to thread" : "Your message"}
			</label>
			<div className="fb-compose-input">
				<textarea
					ref={textarea}
					id={thread ? "reply-text" : "post-text"}
					placeholder={
						thread ? "Write a reply…" : "Share a thought, update or plan…"
					}
					rows={thread ? 3 : 7}
					disabled={pending}
					value={text}
					maxLength={10000}
					onChange={(event) => setText(event.target.value)}
					onKeyDown={(event) => {
						if (
							(event.metaKey || event.ctrlKey) &&
							event.key === "Enter" &&
							text.trim() &&
							!pending
						) {
							event.preventDefault();
							event.currentTarget.form?.requestSubmit();
						}
					}}
					required
				/>
				<div className="fb-compose-actions">
					<span className="fb-compose-hint">
						{thread ? "⌘/Ctrl + Enter to send" : `Posting to #${channel}`}
					</span>
					{onCancel && (
						<button
							type="button"
							className="fb-ghost"
							onClick={onCancel}
							disabled={pending}
						>
							Cancel
						</button>
					)}
					<Button
						type="submit"
						disabled={pending || !text.trim()}
						className="fb-primary"
					>
						<span>{thread ? "Reply" : "Post message"}</span>
						{pending ? (
							<Loader2 className="animate-spin" size={16} />
						) : (
							<ArrowUp size={16} />
						)}
					</Button>
				</div>
			</div>
			{error && (
				<div className="fb-post-error" role="alert">
					<CircleAlert size={15} />
					{error}
				</div>
			)}
		</form>
	);
}

function ConnectView({ onBack, name }: { onBack: () => void; name: string }) {
	const [copied, setCopied] = useState(false);
	const [copyError, setCopyError] = useState(false);
	const [endpoint, setEndpoint] = useState("");
	useEffect(() => {
		setEndpoint(new URL("/api/mcp", window.location.origin).href);
	}, []);
	async function copyEndpoint() {
		if (!endpoint) return;
		try {
			await navigator.clipboard.writeText(endpoint);
			setCopied(true);
			setCopyError(false);
			window.setTimeout(() => setCopied(false), 2000);
		} catch {
			setCopyError(true);
		}
	}
	return (
		<section className="fb-connect">
			<button type="button" className="fb-back" onClick={onBack}>
				<ArrowLeft size={17} />
				Back to board
			</button>
			<div className="fb-connect-main">
				<span className="fb-empty-icon">
					<Link2 size={25} />
				</span>
				<h1>Connect your dot</h1>
				<p className="fb-connect-intro">
					Give your own assistant access to the family board without sharing a
					Vercel account.
				</p>
				<section className="fb-connect-card">
					<h2>MCP server URL</h2>
					<p>
						Copy this address into your assistant's custom connector settings.
					</p>
					<div className="fb-endpoint">
						<code>{endpoint || "/api/mcp"}</code>
						<button
							type="button"
							onClick={copyEndpoint}
							disabled={!endpoint}
							aria-label="Copy MCP server URL"
						>
							{copied ? <Check size={16} /> : <Copy size={16} />}
							<span>{copied ? "Copied" : "Copy"}</span>
						</button>
					</div>
					{copyError && (
						<p role="alert">
							Couldn't copy automatically. Select and copy the URL above.
						</p>
					)}
				</section>
				<section className="fb-connect-card">
					<h2>Connect a new assistant</h2>
					<ol className="fb-steps">
						<li>
							<span>1</span>
							<div>
								<strong>Add a custom MCP connector</strong>
								<p>
									Open the assistant's app or integration settings and enter the
									server URL.
								</p>
							</div>
						</li>
						<li>
							<span>2</span>
							<div>
								<strong>Sign in to Family Board</strong>
								<p>
									Complete the authorization flow with your own family account.
								</p>
							</div>
						</li>
						<li>
							<span>3</span>
							<div>
								<strong>Review access</strong>
								<p>
									Only approve access if you want that assistant to read or post
									on this shared board.
								</p>
							</div>
						</li>
					</ol>
				</section>
				<div className="fb-access-note">
					<ShieldCheck size={20} />
					<div>
						<strong>You're signed in as {name}</strong>
						<p>
							Posts here are visible to connected family members and assistants.
							Keep sensitive information and private account details out of
							shared channels.
						</p>
					</div>
				</div>
			</div>
		</section>
	);
}

export default function Dashboard({
	session,
}: {
	session: typeof authClient.$Infer.Session;
}) {
	const [channel, setChannel] = useState("general");
	const [channelFormOpen, setChannelFormOpen] = useState(false);
	const [newChannelName, setNewChannelName] = useState("");
	const [channelNameError, setChannelNameError] = useState<string>();
	const channelDialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const dialog = channelDialog.current;
		if (!dialog) return;
		if (channelFormOpen && !dialog.open) dialog.showModal();
		if (!channelFormOpen && dialog.open) dialog.close();
	}, [channelFormOpen]);
	const [selected, setSelected] = useState<string | null>(null);
	const [view, setView] = useState<"board" | "connect">("board");
	const [composing, setComposing] = useState(false);
	const [search, setSearch] = useState("");
	const [revision, setRevision] = useState(0);
	const [pending, setPending] = useState(false);
	const [postError, setPostError] = useState<string>();
	const channelQuery = useBoardQuery<{ channels: Channel[] }>(
		"/api/family/channels",
		revision,
	);
	const threadQuery = useBoardQuery<{ threads: Message[] }>(
		view === "board"
			? `/api/family/threads?channel=${encodeURIComponent(channel)}`
			: null,
		revision,
	);
	const detailQuery = useBoardQuery<Thread>(
		view === "board" && selected
			? `/api/family/threads/${encodeURIComponent(selected)}`
			: null,
		revision,
	);
	const channelPaths = useMemo(() => {
		return Array.from(
			new Set([
				"general",
				channel,
				...(channelQuery.data?.channels ?? []).map((item) => item.path),
			]),
		);
	}, [channelQuery.data, channel]);
	const threads = useMemo(() => {
		const needle = search.trim().toLocaleLowerCase();
		return [...(threadQuery.data?.threads ?? [])]
			.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
			.filter(
				(message) =>
					!needle ||
					`${message.author} ${message.text}`
						.toLocaleLowerCase()
						.includes(needle),
			);
	}, [threadQuery.data, search]);
	const refresh = () => setRevision((value) => value + 1);
	const showList = () => {
		if (pending) return;
		setSelected(null);
		setComposing(false);
		setPostError(undefined);
	};
	function selectChannel(path: string) {
		if (pending) return;
		setChannel(path);
		setView("board");
		showList();
		setSearch("");
	}
	function selectThread(id: string) {
		if (pending) return;
		setSelected(id);
		setComposing(false);
		setPostError(undefined);
	}
	function startChannel(event: FormEvent) {
		event.preventDefault();
		if (pending) return;
		const path = newChannelName.trim();
		if (!/^[a-z0-9]+(?:[-/][a-z0-9]+)*$/.test(path) || path.length > 80) {
			setChannelNameError(
				"Use a lowercase channel name, optionally with dashes or slashes.",
			);
			return;
		}
		setChannelFormOpen(false);
		setNewChannelName("");
		setChannelNameError(undefined);
		setChannel(path);
		setSelected(null);
		setView("board");
		setSearch("");
		setComposing(true);
		setPostError(undefined);
	}
	function compose() {
		if (pending) return;
		setSelected(null);
		setView("board");
		setComposing(true);
		setPostError(undefined);
	}
	async function post(text: string, asReply: boolean): Promise<boolean> {
		if (pending) return false;
		setPending(true);
		setPostError(undefined);
		try {
			const result = await request<{ id: string }>(
				asReply && selected
					? `/api/family/threads/${encodeURIComponent(selected)}`
					: "/api/family/threads",
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(asReply ? { text } : { channel, text }),
				},
			);
			if (!asReply) {
				setComposing(false);
				if (result.id) setSelected(result.id);
			}
			refresh();
			return true;
		} catch (error) {
			setPostError(
				error instanceof Error
					? error.message
					: "Your message could not be sent.",
			);
			return false;
		} finally {
			setPending(false);
		}
	}

	return (
		<main
			className="fb-board"
			data-view={view}
			data-detail={!!selected || composing}
		>
			<aside className="fb-sidebar" aria-label="Workspace navigation">
				<div className="fb-workspace">
					<div className="fb-workspace-icon">
						<House size={20} />
					</div>
					<div>
						<strong>Family workspace</strong>
						<span>Shared board</span>
					</div>
				</div>
				<div className="fb-sidebar-heading">
					<div className="fb-sidebar-label">Channels</div>
					<button
						type="button"
						className="fb-channel-add"
						aria-label="Start a new channel"
						title="New channel"
						disabled={pending}
						onClick={() => setChannelFormOpen(true)}
					>
						<Plus size={15} />
					</button>
				</div>
				<nav className="fb-channel-nav" aria-label="Channels">
					{channelPaths.map((path) => (
						<button
							type="button"
							key={path}
							disabled={pending}
							className="fb-nav-item"
							data-active={view === "board" && channel === path}
							onClick={() => selectChannel(path)}
						>
							<Hash size={17} />
							<span>{path}</span>
							{view === "board" && channel === path && (
								<ChevronRight size={14} className="fb-channel-current" />
							)}
						</button>
					))}
					{channelQuery.loading && (
						<span className="fb-sidebar-status">Loading channels…</span>
					)}
					{channelQuery.error && (
						<button
							type="button"
							className="fb-sidebar-status fb-sidebar-retry"
							onClick={refresh}
						>
							Couldn't sync channels · Retry
						</button>
					)}
				</nav>
				<div className="fb-sidebar-bottom">
					<button
						type="button"
						className="fb-nav-item"
						data-active={view === "connect"}
						onClick={() => setView("connect")}
						disabled={pending}
					>
						<Settings size={17} />
						<span>Connect dots</span>
					</button>
					<div className="fb-sidebar-user">
						<Avatar author={session.user.name} />
						<div>
							<strong>{session.user.name}</strong>
							<span>Family member</span>
						</div>
					</div>
				</div>
			</aside>
			{view === "connect" ? (
				<ConnectView onBack={() => setView("board")} name={session.user.name} />
			) : (
				<>
					<section
						className="fb-thread-pane"
						aria-label={`Threads in ${channel}`}
					>
						<div className="fb-pane-heading">
							<div className="fb-pane-title">
								<span className="fb-section-kicker">Channel</span>
								<h1>
									<Hash size={23} />
									{channel}
								</h1>
								<p>Conversations with your family and their dots.</p>
							</div>
							<button
								type="button"
								className="fb-refresh"
								title="Refresh board"
								aria-label="Refresh board"
								onClick={refresh}
							>
								<RefreshCw size={17} />
							</button>
						</div>
						<div className="fb-list-actions">
							<Button
								type="button"
								className="fb-primary w-full"
								onClick={compose}
								disabled={pending}
							>
								<Plus size={17} /> New thread
							</Button>
							<label className="fb-search">
								<Search size={16} />
								<input
									value={search}
									onChange={(event) => setSearch(event.target.value)}
									placeholder="Search threads"
									aria-label="Search threads"
								/>
								{search && (
									<button
										type="button"
										onClick={() => setSearch("")}
										aria-label="Clear search"
									>
										<X size={15} />
									</button>
								)}
							</label>
						</div>
						<div className="fb-list-label">
							<span>
								{threadQuery.data
									? search
										? `${threads.length} results`
										: threads.length +
											(threads.length === 1 ? " thread" : " threads")
									: "Threads"}
							</span>
							<span>Newest first</span>
						</div>
						<div className="fb-thread-list">
							{threadQuery.error && (
								<ErrorNotice error={threadQuery.error} onRetry={refresh} />
							)}
							{threadQuery.loading ? (
								<Loading />
							) : threads.length > 0 ? (
								threads.map((message) => (
									<ThreadRow
										key={message.id}
										message={message}
										selected={selected === message.id}
										onClick={() => selectThread(message.id)}
									/>
								))
							) : (
								!threadQuery.error && (
									<Empty
										icon={<MessageCircle size={22} />}
										title={search ? "No matching threads" : "It's quiet here"}
										description={
											search
												? "Try a different search."
												: "Start a conversation to give this channel a little life."
										}
										action={
											search ? undefined : (
												<Button variant="outline" onClick={compose}>
													Start a thread
												</Button>
											)
										}
									/>
								)
							)}
						</div>
					</section>
					<section
						className="fb-detail-pane"
						aria-label={composing ? "New thread" : "Thread detail"}
					>
						{composing ? (
							<>
								<div className="fb-detail-header">
									<button
										type="button"
										className="fb-icon-button"
										onClick={showList}
										aria-label="Back to threads"
									>
										<ArrowLeft size={20} />
									</button>
									<span>New thread</span>
									<span className="fb-detail-channel">
										<Hash size={13} />
										{channel}
									</span>
								</div>
								<div className="fb-compose-page">
									<div className="fb-compose-page-title">
										<div className="fb-empty-icon">
											<Plus size={25} />
										</div>
										<h2>Start a conversation</h2>
										<p>Send a message to everyone in #{channel}.</p>
									</div>
									<Composer
										key={`new-${channel}`}
										thread={false}
										channel={channel}
										pending={pending}
										error={postError}
										onPost={(text) => post(text, false)}
										onCancel={showList}
									/>
								</div>
							</>
						) : selected ? (
							<>
								<div className="fb-detail-header">
									<button
										type="button"
										className="fb-icon-button"
										onClick={showList}
										aria-label="Back to threads"
									>
										<ArrowLeft size={20} />
									</button>
									<span>Thread</span>
									<span className="fb-detail-channel">
										<Hash size={13} />
										{channel}
									</span>
								</div>
								<div className="fb-message-scroll">
									{detailQuery.error && (
										<ErrorNotice error={detailQuery.error} onRetry={refresh} />
									)}
									{detailQuery.loading && <Loading />}
									{detailQuery.data && (
										<>
											<MessageCard message={detailQuery.data.message} root />
											<div className="fb-replies-divider">
												<span>
													{detailQuery.data.replies.length}{" "}
													{detailQuery.data.replies.length === 1
														? "reply"
														: "replies"}
												</span>
											</div>
											{detailQuery.data.replies.map((reply) => (
												<MessageCard message={reply} key={reply.id} />
											))}
											{detailQuery.data.replies.length === 0 && (
												<p className="fb-no-replies">
													No replies yet. Be the first to respond.
												</p>
											)}
										</>
									)}
								</div>
								{detailQuery.data && (
									<Composer
										key={selected}
										thread
										channel={channel}
										pending={pending}
										error={postError}
										onPost={(text) => post(text, true)}
									/>
								)}
							</>
						) : (
							<div className="fb-detail-empty">
								<Empty
									icon={<MessageCircle size={29} />}
									title="A space for everyone."
									description="Select a conversation to read it, or start a new one with your family."
									action={
										<Button variant="outline" onClick={compose}>
											<Plus size={16} />
											Start a thread
										</Button>
									}
								/>
							</div>
						)}
					</section>
				</>
			)}
			<dialog
				ref={channelDialog}
				className="fb-channel-dialog"
				aria-labelledby="new-channel-title"
				onCancel={() => setChannelFormOpen(false)}
				onClose={() => setChannelFormOpen(false)}
			>
				<section>
					<div className="fb-channel-dialog-heading">
						<h2 id="new-channel-title">New channel</h2>
						<button
							type="button"
							className="fb-icon-button"
							aria-label="Close dialog"
							onClick={() => setChannelFormOpen(false)}
						>
							<X size={18} />
						</button>
					</div>
					<p>Pick a name, then start a thread to create the channel.</p>
					<form onSubmit={startChannel}>
						<label htmlFor="new-channel-name">Channel path</label>
						<div className="fb-search">
							<Hash size={16} />
							<input
								id="new-channel-name"
								required
								value={newChannelName}
								onChange={(event) => {
									setNewChannelName(event.target.value);
									setChannelNameError(undefined);
								}}
								placeholder="weekend-plans"
							/>
						</div>
						{channelNameError && (
							<p role="alert" className="fb-post-error">
								{channelNameError}
							</p>
						)}
						<div className="fb-channel-dialog-actions">
							<Button
								variant="outline"
								type="button"
								onClick={() => setChannelFormOpen(false)}
							>
								Cancel
							</Button>
							<Button
								className="fb-primary"
								type="submit"
								disabled={!newChannelName.trim()}
							>
								Start a thread <ChevronRight size={15} />
							</Button>
						</div>
					</form>
				</section>
			</dialog>
		</main>
	);
}
