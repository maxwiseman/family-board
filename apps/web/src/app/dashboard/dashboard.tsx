"use client";

import {
	Alert,
	AlertAction,
	AlertDescription,
	AlertTitle,
} from "@family-board/ui/components/alert";
import { Button } from "@family-board/ui/components/button";
import { Checkbox } from "@family-board/ui/components/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@family-board/ui/components/dialog";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from "@family-board/ui/components/empty";
import {
	Field,
	FieldDescription,
	FieldError,
	FieldLabel,
	FieldLegend,
	FieldSet,
} from "@family-board/ui/components/field";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupButton,
	InputGroupInput,
} from "@family-board/ui/components/input-group";
import { Marker, MarkerContent } from "@family-board/ui/components/marker";
import {
	MessageScroller,
	MessageScrollerButton,
	MessageScrollerContent,
	MessageScrollerItem,
	MessageScrollerProvider,
	MessageScrollerViewport,
} from "@family-board/ui/components/message-scroller";
import {
	SidebarInset,
	SidebarProvider,
	SidebarTrigger,
} from "@family-board/ui/components/sidebar";
import { Skeleton } from "@family-board/ui/components/skeleton";
import { cn } from "@family-board/ui/lib/utils";
import {
	ChevronLeft,
	CircleAlert,
	Hash,
	ListTodo,
	LockKeyhole,
	RefreshCw,
	Search,
	SearchX,
	Users,
	X,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";

import type { authClient } from "@/lib/auth-client";

import { AppSidebar } from "./app-sidebar";
import {
	type Channel,
	channelLabel,
	clearBoardCache,
	dayKey,
	formatDay,
	type Message,
	type Person,
	request,
	type Thread,
	useBoardQuery,
} from "./board-api";
import { Composer } from "./composer";
import { DirectMessageDialog, MemberAvatar } from "./direct-messages";

import { useLiveBoard } from "./live";
import { MessageRow } from "./message-row";
import { type SettingsTab, SettingsView } from "./settings-view";
import { makeTask, TaskDetails } from "./tasks";
import { TasksToolbar, TasksView } from "./tasks-view";

const GROUP_WINDOW_MS = 5 * 60 * 1000;
const REPLY_LAYOUT_KEY = "family-board:reply-layout";
const CHANNEL_ORDER_KEY = "family-board:channel-order";

export default function Dashboard({
	session,
}: {
	session: typeof authClient.$Infer.Session;
}) {
	const [channel, setChannel] = useState("general");
	const [view, setView] = useState<"board" | "tasks" | "settings">("board");
	const [settingsTab, setSettingsTab] = useState<SettingsTab>("profile");
	const [taskChannel, setTaskChannel] = useState("");
	const [selected, setSelected] = useState<string | null>(null);
	const [inlineReplies, setInlineReplies] = useState(true);
	const [composerFocus, setComposerFocus] = useState(0);
	const [replyTarget, setReplyTarget] = useState<{
		id: string;
		label: string;
	} | null>(null);
	function changeReplyLayout(inline: boolean) {
		setInlineReplies(inline);
		setSelected(null);
		setReplyTarget(null);
		try {
			localStorage.setItem(REPLY_LAYOUT_KEY, inline ? "inline" : "panel");
		} catch {}
	}
	const [search, setSearch] = useState("");
	const [searchOpen, setSearchOpen] = useState(false);
	const [revision, setRevision] = useState(0);
	const [pending, setPending] = useState(false);
	const [postError, setPostError] = useState<{
		target: "channel" | "thread";
		message: string;
	}>();
	const [dmDialogOpen, setDmDialogOpen] = useState(false);
	const [channelDialogOpen, setChannelDialogOpen] = useState(false);
	const [managing, setManaging] = useState<Channel | null>(null);
	const [channelOrder, setChannelOrder] = useState<string[]>([]);

	useEffect(() => {
		try {
			if (localStorage.getItem(REPLY_LAYOUT_KEY) === "panel")
				setInlineReplies(false);
			const raw = window.localStorage.getItem(CHANNEL_ORDER_KEY);
			if (raw) {
				const parsed = JSON.parse(raw);
				if (Array.isArray(parsed)) {
					setChannelOrder(
						parsed.filter((v): v is string => typeof v === "string"),
					);
				}
			}
		} catch {
			// Ignore storage errors (private browsing, etc.)
		}
	}, []);

	const channelQuery = useBoardQuery<{ channels: Channel[] }>(
		"/api/family/channels",
		revision,
	);
	const threadQuery = useBoardQuery<{ threads: Message[] }>(
		view === "board"
			? `/api/family/threads?channel=${encodeURIComponent(channel)}${inlineReplies ? "&replies=inline" : ""}`
			: null,
		revision,
	);
	const tasksQuery = useBoardQuery<{ tasks: Message[] }>(
		"/api/family/tasks",
		revision,
	);
	const liveStatus = useLiveBoard(
		(channelQuery.data?.channels ?? [])
			.filter((c) => c.private)
			.map((c) => c.path)
			.sort()
			.join(","),
	);
	const detailQuery = useBoardQuery<Thread>(
		view !== "settings" && selected
			? `/api/family/threads/${encodeURIComponent(selected)}`
			: null,
		revision,
	);

	const channelInfo = channelQuery.data?.channels.find(
		(item) => item.path === channel,
	);
	const channelLabels = useMemo(
		() =>
			Object.fromEntries(
				(channelQuery.data?.channels ?? [])
					.filter((c) => c.name?.trim())
					.map((c) => [c.path, c.name ?? ""]),
			),
		[channelQuery.data],
	);
	const channelName = channelLabel(channel, channelLabels);
	const directMessages = (channelQuery.data?.channels ?? []).filter(
		(c) => c.directMemberId,
	);
	const dmPeers = new Map(
		directMessages.map((c) => [c.path, c.directMemberId]),
	);
	function dmParticipants(path: string) {
		const peer = dmPeers.get(path);
		return peer ? [`family:member:${session.user.id}`, peer] : undefined;
	}
	const dm = channelInfo?.directMemberId ? channelInfo : undefined;
	function conversationLabel(path: string) {
		const name = channelLabel(path, channelLabels);
		// Private channels have ordinary names, not #slugs.
		return dmPeers.has(path) || path.startsWith("private/") ? name : `#${name}`;
	}
	const previouslyVisible = useRef(new Set<string>());
	useEffect(() => {
		if (!channelQuery.data) return;
		if (
			channel.startsWith("private/") &&
			previouslyVisible.current.has(channel) &&
			!channelInfo
		) {
			setChannel("general");
			setSelected(null);
			setReplyTarget(null);
		}
		previouslyVisible.current = new Set(
			channelQuery.data.channels.map((item) => item.path),
		);
	}, [channel, channelQuery.data, channelInfo]);

	const channelPaths = useMemo(() => {
		const paths = Array.from(
			new Set([
				"general",
				...(channelQuery.data?.channels ?? []).map((item) => item.path),
				channel,
			]),
		);
		if (channelOrder.length === 0) return paths;
		const rank = new Map(channelOrder.map((p, i) => [p, i]));
		return [...paths].sort(
			(a, b) =>
				(rank.get(a) ?? Number.MAX_SAFE_INTEGER) -
				(rank.get(b) ?? Number.MAX_SAFE_INTEGER),
		);
	}, [channelQuery.data, channel, channelOrder]);

	const sidebarChannels = channelPaths.filter((path) => !dmPeers.has(path));
	const taskLabels = Object.fromEntries(
		channelPaths.map((path) => [
			path,
			dmPeers.has(path)
				? `DM with ${channelLabel(path, channelLabels)}`
				: conversationLabel(path),
		]),
	);

	function reorderChannel(from: string, to: string) {
		if (from === to) return;
		const list = [...sidebarChannels];
		const fromIndex = list.indexOf(from);
		const toIndex = list.indexOf(to);
		if (fromIndex === -1 || toIndex === -1) return;
		const [moved] = list.splice(fromIndex, 1);
		if (!moved) return;
		list.splice(toIndex, 0, moved);
		setChannelOrder(list);
		try {
			window.localStorage.setItem(CHANNEL_ORDER_KEY, JSON.stringify(list));
		} catch {
			// Ignore storage errors
		}
	}

	const messages = useMemo(() => {
		const needle = search.trim().toLocaleLowerCase();
		return [...(threadQuery.data?.threads ?? [])]
			.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
			.filter(
				(message) =>
					!needle ||
					`${message.author} ${message.text}`
						.toLocaleLowerCase()
						.includes(needle),
			);
	}, [threadQuery.data, search]);

	const refresh = () => setRevision((value) => value + 1);

	function selectChannel(path: string) {
		if (pending) return;
		setChannel(path);
		setReplyTarget(null);
		setView("board");
		setSelected(null);
		setSearch("");
		setSearchOpen(false);
		setPostError(undefined);
	}

	function openThread(id: string) {
		if (pending) return;
		setSelected(id);
		setPostError(undefined);
	}

	async function post(
		text: string,
		attachments: string[],
		target: "thread" | "channel",
	): Promise<boolean> {
		if (pending) return false;
		const replyId = target === "thread" ? selected : replyTarget?.id;
		setPending(true);
		setPostError(undefined);
		try {
			await request<{ id: string }>(
				replyId
					? `/api/family/threads/${encodeURIComponent(replyId)}`
					: "/api/family/threads",
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(
						replyId ? { text, attachments } : { channel, text, attachments },
					),
				},
			);
			if (target === "channel") setReplyTarget(null);
			refresh();
			return true;
		} catch (error) {
			setPostError({
				target,
				message:
					error instanceof Error
						? error.message
						: "Your message could not be sent.",
			});
			return false;
		} finally {
			setPending(false);
		}
	}

	return (
		<SidebarProvider className="h-dvh">
			<AppSidebar
				channels={sidebarChannels}
				channelLabels={channelLabels}
				directMessages={directMessages}
				onNewDM={() => setDmDialogOpen(true)}
				activeChannel={channel}
				view={view}
				settingsTab={settingsTab}
				inlineReplies={inlineReplies}
				loading={channelQuery.loading}
				error={channelQuery.error}
				disabled={pending}
				user={{
					name: session.user.name,
					email: session.user.email,
					image: session.user.image,
				}}
				onSelectChannel={selectChannel}
				onReorderChannel={reorderChannel}
				onNewChannel={() => setChannelDialogOpen(true)}
				live={liveStatus}
				openTasks={
					(tasksQuery.data?.tasks ?? []).filter((t) =>
						["waiting", "ready", "claimed", "blocked"].includes(
							t.task?.state ?? "",
						),
					).length
				}
				onOpenTasks={() => {
					if (pending) return;
					setView("tasks");
					setSelected(null);
				}}
				onOpenSettings={(tab) => {
					if (pending) return;
					setSettingsTab(tab);
					setView("settings");
					setSelected(null);
				}}
				onRetry={refresh}
			/>
			<SidebarInset className="bg-sidebar min-h-0 min-w-0 flex-row gap-2 overflow-hidden md:peer-data-[variant=inset]:shadow-none">
				<Panel
					aria-label={
						view === "settings"
							? "Settings"
							: view === "tasks"
								? "Tasks"
								: `Messages in ${channelName}`
					}
					className={cn("flex-1", selected && "hidden md:flex")}
				>
					<header className="flex h-14 shrink-0 items-center gap-2 px-3 max-md:mt-[env(safe-area-inset-top)]">
						<SidebarTrigger className="md:hidden" />
						{view === "settings" || view === "tasks" ? (
							<>
								<h1 className="bg-muted rounded-full px-3.5 py-1.5 text-sm font-medium">
									{view === "settings" ? "Settings" : "Tasks"}
								</h1>
								{view === "tasks" && (
									<TasksToolbar
										channel={taskChannel}
										onChannelChange={setTaskChannel}
										channels={channelPaths}
										channelLabels={taskLabels}
									/>
								)}
							</>
						) : (
							<>
								<h1 className="bg-muted flex min-w-0 items-center gap-1 rounded-full py-1.5 pr-3.5 pl-2.5 text-sm font-medium">
									{dm ? (
										<MemberAvatar person={dm} />
									) : channelInfo?.private ? (
										<LockKeyhole className="size-3.5 shrink-0" />
									) : (
										<Hash className="text-muted-foreground size-3.5 shrink-0" />
									)}
									<span className="truncate">{channelName}</span>
								</h1>
								<div className="ml-auto flex items-center gap-1">
									{channelInfo?.canManage && (
										<Button
											variant="ghost"
											size="icon-sm"
											aria-label="Manage channel access"
											onClick={() => setManaging(channelInfo)}
										>
											<Users />
										</Button>
									)}
									<SearchField
										className="hidden w-52 sm:flex"
										label={`Search ${conversationLabel(channel)}`}
										value={search}
										onChange={setSearch}
									/>
									<Button
										variant="ghost"
										size="icon-sm"
										className="sm:hidden"
										aria-label={searchOpen ? "Close search" : "Search"}
										aria-expanded={searchOpen}
										onClick={() => {
											setSearchOpen(!searchOpen);
											setSearch("");
										}}
									>
										{searchOpen ? <X /> : <Search />}
									</Button>
									<Button
										variant="ghost"
										size="icon-sm"
										onClick={refresh}
										aria-label="Refresh"
										title="Refresh"
									>
										<RefreshCw />
									</Button>
								</div>
							</>
						)}
					</header>
					{/* There's no room beside the title on phones, so search opens below it. */}
					{view === "board" && searchOpen && (
						<div className="shrink-0 px-3 pb-2 sm:hidden">
							<SearchField
								autoFocus
								label={`Search ${conversationLabel(channel)}`}
								value={search}
								onChange={setSearch}
							/>
						</div>
					)}
					{view === "settings" ? (
						<SettingsView
							tab={settingsTab}
							onTabChange={setSettingsTab}
							inlineReplies={inlineReplies}
							onReplyLayoutChange={changeReplyLayout}
							user={{
								name: session.user.name,
								email: session.user.email,
								image: session.user.image,
							}}
							onProfileSaved={() => {
								clearBoardCache();
								refresh();
							}}
						/>
					) : view === "tasks" ? (
						<TasksView
							tasks={tasksQuery.data?.tasks ?? []}
							loading={tasksQuery.loading}
							error={tasksQuery.error}
							channel={taskChannel}
							channels={channelPaths}
							channelLabels={taskLabels}
							selected={selected}
							onOpenTask={openThread}
						/>
					) : (
						<>
							<ChannelFeed
								key={channel}
								channel={channelName}
								isPrivate={channel.startsWith("private/")}
								dm={dm}
								messages={messages}
								searching={!!search.trim()}
								loading={threadQuery.loading}
								error={threadQuery.error}
								selected={selected ?? replyTarget?.id ?? null}
								onRetry={refresh}
								onOpenThread={(message) => {
									if (!inlineReplies) {
										openThread(message.id);
										return;
									}
									if (pending) return;
									const handle = message.replyTo
										? message.replyTo.handle
										: message.authorHandle;
									setReplyTarget({
										id: message.replyTo?.id ?? message.id,
										label: handle
											? `@${handle}`
											: message.replyTo
												? "an earlier message"
												: message.author,
									});
									setPostError(undefined);
									setComposerFocus((value) => value + 1);
								}}
							/>
							{replyTarget && (
								<div className="bg-muted mx-3 flex items-center justify-between gap-2 rounded-lg px-3 py-1 text-sm">
									<span className="truncate">
										Replying to <strong>{replyTarget.label}</strong>
									</span>
									<Button
										size="icon-sm"
										variant="ghost"
										disabled={pending}
										aria-label="Cancel reply"
										onClick={() => {
											setReplyTarget(null);
											setComposerFocus((value) => value + 1);
										}}
									>
										<X />
									</Button>
								</div>
							)}
							<Composer
								key={`channel-${channel}`}
								focusRequest={composerFocus}
								channel={channel}
								dmParticipants={dmParticipants(channel)}
								autoFocus
								placeholder={`Message ${conversationLabel(channel)}`}
								pending={pending}
								error={
									postError?.target === "channel"
										? postError.message
										: undefined
								}
								onPost={(text, files) => post(text, files, "channel")}
							/>
						</>
					)}
				</Panel>
				{view !== "settings" && selected && (
					<Panel aria-label="Thread" className="w-full md:w-96 lg:w-[440px]">
						<header className="flex h-14 shrink-0 items-center gap-2 px-3 max-md:mt-[env(safe-area-inset-top)]">
							{/* On phones the thread replaces the feed, so it gets a back button. */}
							<Button
								variant="ghost"
								size="icon-sm"
								className="md:hidden"
								onClick={() => !pending && setSelected(null)}
								aria-label="Back"
							>
								<ChevronLeft />
							</Button>
							<h2 className="bg-muted rounded-full px-3.5 py-1.5 text-sm font-medium">
								{detailQuery.data?.message.task ? "Task" : "Thread"}
							</h2>
							<span className="text-muted-foreground truncate text-sm">
								{conversationLabel(
									detailQuery.data?.message.channel ?? channel,
								)}
							</span>
							{detailQuery.data && !detailQuery.data.message.task && (
								<Button
									variant="ghost"
									size="sm"
									className="ml-auto"
									onClick={() =>
										detailQuery.data && void makeTask(detailQuery.data.message)
									}
								>
									<ListTodo data-icon="inline-start" />
									Make task
								</Button>
							)}
							<Button
								variant="ghost"
								size="icon-sm"
								className={cn(
									"max-md:hidden",
									(!detailQuery.data || detailQuery.data.message.task) &&
										"ml-auto",
								)}
								onClick={() => !pending && setSelected(null)}
								aria-label="Close thread"
							>
								<X />
							</Button>
						</header>
						{detailQuery.data?.message.task && (
							<TaskDetails message={detailQuery.data.message} />
						)}
						<ThreadFeed
							key={selected}
							thread={detailQuery.data}
							loading={detailQuery.loading}
							error={detailQuery.error}
							onRetry={refresh}
						/>
						{detailQuery.data && (
							<Composer
								key={`thread-${selected}`}
								channel={detailQuery.data.message.channel}
								dmParticipants={dmParticipants(
									detailQuery.data.message.channel,
								)}
								autoFocus
								placeholder="Reply…"
								pending={pending}
								error={
									postError?.target === "thread" ? postError.message : undefined
								}
								onPost={(text, files) => post(text, files, "thread")}
							/>
						)}
					</Panel>
				)}
			</SidebarInset>
			{dmDialogOpen && (
				<DirectMessageDialog
					ownerId={session.user.id}
					onClose={() => setDmDialogOpen(false)}
					onOpen={(conversation) => {
						const channels = channelQuery.data?.channels ?? [];
						if (!channels.some((c) => c.path === conversation.path))
							channelQuery.setData({ channels: [...channels, conversation] });
						setDmDialogOpen(false);
						selectChannel(conversation.path);
						refresh();
					}}
				/>
			)}
			<NewChannelDialog
				open={channelDialogOpen}
				ownerId={session.user.id}
				onOpenChange={setChannelDialogOpen}
				onCreate={(path) => {
					refresh();
					selectChannel(path);
					setChannelDialogOpen(false);
				}}
			/>
			{managing && (
				<EditChannelAccess
					channel={managing}
					ownerId={session.user.id}
					onClose={() => setManaging(null)}
				/>
			)}
		</SidebarProvider>
	);
}

function SearchField({
	label,
	value,
	onChange,
	className,
	autoFocus,
}: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	className?: string;
	autoFocus?: boolean;
}) {
	return (
		<InputGroup className={className}>
			<InputGroupAddon>
				<Search />
			</InputGroupAddon>
			<InputGroupInput
				autoFocus={autoFocus}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				placeholder="Search"
				aria-label={label}
			/>
			{value && (
				<InputGroupAddon align="inline-end">
					<InputGroupButton
						size="icon-xs"
						onClick={() => onChange("")}
						aria-label="Clear search"
					>
						<X />
					</InputGroupButton>
				</InputGroupAddon>
			)}
		</InputGroup>
	);
}

/** A floating rounded surface; full-bleed on mobile. */
function Panel({ className, ...props }: React.ComponentProps<"section">) {
	return (
		<section
			className={cn(
				"bg-card md:ring-foreground/5 dark:md:ring-foreground/10 flex min-h-0 min-w-0 flex-col overflow-hidden md:rounded-3xl md:shadow-sm md:ring-1",
				className,
			)}
			{...props}
		/>
	);
}

function ChannelFeed({
	channel,
	isPrivate,
	dm,
	messages,
	searching,
	loading,
	error,
	selected,
	onRetry,
	onOpenThread,
}: {
	channel: string;
	isPrivate: boolean;
	dm?: Channel;
	messages: Message[];
	searching: boolean;
	loading: boolean;
	error?: string;
	selected: string | null;
	onRetry: () => void;
	onOpenThread: (message: Message) => void;
}) {
	if (loading) return <FeedSkeleton />;

	return (
		<MessageScrollerProvider autoScroll defaultScrollPosition="end">
			<MessageScroller className="flex-1">
				<MessageScrollerViewport>
					<MessageScrollerContent className="gap-0 px-2 pb-4">
						{error && (
							<MessageScrollerItem className="px-3 pt-2">
								<ErrorAlert error={error} onRetry={onRetry} />
							</MessageScrollerItem>
						)}
						{searching ? (
							messages.length === 0 && (
								<MessageScrollerItem>
									<Empty>
										<EmptyHeader>
											<EmptyMedia variant="icon">
												<SearchX />
											</EmptyMedia>
											<EmptyTitle>No results</EmptyTitle>
											<EmptyDescription>
												No messages match your search.
											</EmptyDescription>
										</EmptyHeader>
									</Empty>
								</MessageScrollerItem>
							)
						) : dm ? (
							<MessageScrollerItem className="mt-auto px-3 pt-10 pb-4">
								<div className="flex items-center gap-3">
									<MemberAvatar person={dm} size="lg" />
									<div className="min-w-0">
										<h2 className="truncate text-xl font-semibold">
											{channel}
										</h2>
										<p className="text-muted-foreground text-sm">
											Only you, {channel}, and the assistants connected to
											either account can read and reply.
										</p>
									</div>
								</div>
							</MessageScrollerItem>
						) : (
							<MessageScrollerItem className="mt-auto px-3 pt-10 pb-4">
								<div className="flex flex-col gap-1">
									<h2 className="flex items-center gap-1 text-2xl font-bold tracking-tight">
										{isPrivate ? (
											<LockKeyhole className="text-muted-foreground size-5" />
										) : (
											<Hash className="text-muted-foreground size-6" />
										)}
										{channel}
									</h2>
									<p className="text-muted-foreground">
										This is the very beginning of the{" "}
										<span className="text-foreground font-medium">
											{isPrivate ? channel : `#${channel}`}
										</span>{" "}
										channel.
									</p>
								</div>
							</MessageScrollerItem>
						)}
						{messages.map((message, index) => {
							const previous = messages[index - 1];
							const newDay =
								!previous ||
								dayKey(previous.createdAt) !== dayKey(message.createdAt);
							const compact =
								!searching &&
								!message.replyTo &&
								!previous?.replyTo &&
								!newDay &&
								previous?.author === message.author &&
								!previous.replyCount &&
								// A task's status sits beside the name, so it always gets a full row.
								!previous.task &&
								!message.task &&
								Date.parse(message.createdAt) - Date.parse(previous.createdAt) <
									GROUP_WINDOW_MS;
							return (
								<MessageScrollerItem
									key={message.id}
									messageId={message.id}
									allowOverflow
								>
									{newDay && (
										<Marker variant="separator" className="px-3 py-3 text-xs">
											<MarkerContent className="font-medium">
												{formatDay(message.createdAt)}
											</MarkerContent>
										</Marker>
									)}
									<MessageRow
										message={message}
										compact={compact}
										active={selected === message.id}
										onOpenThread={
											message.deleted ? undefined : () => onOpenThread(message)
										}
										onMakeTask={
											message.deleted || message.task || message.replyTo
												? undefined
												: () => void makeTask(message)
										}
									/>
								</MessageScrollerItem>
							);
						})}
					</MessageScrollerContent>
				</MessageScrollerViewport>
				<MessageScrollerButton />
			</MessageScroller>
		</MessageScrollerProvider>
	);
}

function ThreadFeed({
	thread,
	loading,
	error,
	onRetry,
}: {
	thread?: Thread;
	loading: boolean;
	error?: string;
	onRetry: () => void;
}) {
	if (loading) return <FeedSkeleton rows={2} />;

	return (
		<MessageScrollerProvider autoScroll defaultScrollPosition="end">
			<MessageScroller className="flex-1">
				<MessageScrollerViewport>
					<MessageScrollerContent className="gap-0 px-2 pt-3 pb-4">
						{error && (
							<MessageScrollerItem className="px-3 pt-2">
								<ErrorAlert error={error} onRetry={onRetry} />
							</MessageScrollerItem>
						)}
						{thread && (
							<>
								<MessageScrollerItem
									messageId={thread.message.id}
									allowOverflow
								>
									<MessageRow message={thread.message} />
								</MessageScrollerItem>
								<MessageScrollerItem>
									<Marker variant="separator" className="px-3 py-3 text-xs">
										<MarkerContent>
											{thread.replies.length === 0
												? "No replies yet"
												: thread.replies.length === 1
													? "1 reply"
													: `${thread.replies.length} replies`}
										</MarkerContent>
									</Marker>
								</MessageScrollerItem>
								{thread.replies.map((reply, index) => {
									const previous = thread.replies[index - 1];
									const compact =
										previous?.author === reply.author &&
										Date.parse(reply.createdAt) -
											Date.parse(previous.createdAt) <
											GROUP_WINDOW_MS;
									return (
										<MessageScrollerItem
											key={reply.id}
											messageId={reply.id}
											allowOverflow
										>
											<MessageRow message={reply} compact={compact} />
										</MessageScrollerItem>
									);
								})}
							</>
						)}
					</MessageScrollerContent>
				</MessageScrollerViewport>
				<MessageScrollerButton />
			</MessageScroller>
		</MessageScrollerProvider>
	);
}

function FeedSkeleton({ rows = 4 }: { rows?: number }) {
	return (
		<div
			role="status"
			aria-label="Loading messages"
			className="flex flex-1 flex-col justify-end gap-5 px-5 py-4"
		>
			{Array.from({ length: rows }, (_, index) => (
				<div key={index} className="flex gap-3">
					<Skeleton className="size-8 rounded-full" />
					<div className="flex flex-1 flex-col gap-2">
						<Skeleton className="h-4 w-32" />
						<Skeleton className="h-4 w-3/4" />
					</div>
				</div>
			))}
		</div>
	);
}

function ErrorAlert({
	error,
	onRetry,
}: {
	error: string;
	onRetry: () => void;
}) {
	return (
		<Alert variant="destructive">
			<CircleAlert />
			<AlertTitle>Something went wrong</AlertTitle>
			<AlertDescription>{error}</AlertDescription>
			<AlertAction>
				<Button variant="outline" size="sm" onClick={onRetry}>
					Retry
				</Button>
			</AlertAction>
		</Alert>
	);
}

function ChannelMemberPicker({
	ids,
	ownerId,
	onChange,
}: {
	ids: string[];
	ownerId: string;
	onChange: (ids: string[]) => void;
}) {
	const people = useBoardQuery<{ people: Person[] }>("/api/family/people", 0);
	return (
		<FieldSet className="gap-2">
			<FieldLegend variant="label" className="mb-1.5">
				Other family members (optional)
			</FieldLegend>
			<FieldDescription>
				You’re included automatically. Anyone you add brings their connected
				assistants.
			</FieldDescription>
			{people.error && <FieldError>{people.error}</FieldError>}
			<div className="-mx-2 flex max-h-52 flex-col overflow-y-auto">
				{people.loading && <Skeleton className="mx-2 h-9 rounded-xl" />}
				{people.data?.people
					.filter(
						(person) =>
							!person.agent && person.id !== `family:member:${ownerId}`,
					)
					.map((person) => {
						const id = person.id.replace(/^family:member:/, "");
						return (
							<label
								key={id}
								htmlFor={`channel-member-${id}`}
								className="hover:bg-muted flex cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-sm"
							>
								<MemberAvatar person={person} />
								<span className="min-w-0 flex-1 truncate">{person.name}</span>
								<Checkbox
									id={`channel-member-${id}`}
									checked={ids.includes(id)}
									onCheckedChange={(checked) =>
										onChange(
											checked
												? [...ids, id]
												: ids.filter((value) => value !== id),
										)
									}
								/>
							</label>
						);
					})}
			</div>
		</FieldSet>
	);
}

function NewChannelDialog({
	open,
	ownerId,
	onOpenChange,
	onCreate,
}: {
	open: boolean;
	ownerId: string;
	onOpenChange: (open: boolean) => void;
	onCreate: (path: string) => void;
}) {
	const [name, setName] = useState("");
	const [restricted, setRestricted] = useState(false);
	const [ids, setIds] = useState<string[]>([]);
	const [error, setError] = useState<string>();
	const [pending, setPending] = useState(false);
	function close() {
		if (pending) return;
		onOpenChange(false);
		setError(undefined);
		setRestricted(false);
		setIds([]);
	}
	async function submit(event: FormEvent) {
		event.preventDefault();
		const label = name.trim();
		if (!restricted) {
			if (
				!/^[a-z0-9]+(?:[-/][a-z0-9]+)*$/.test(label) ||
				label.length > 80 ||
				label === "private" ||
				label.startsWith("private/")
			) {
				setError(
					"Use lowercase letters and numbers, with dashes or slashes. The private prefix is reserved.",
				);
				return;
			}
			setName("");
			onCreate(label);
			return;
		}
		setPending(true);
		try {
			const result = await request<Channel>("/api/family/channels", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ name: label, memberIds: ids }),
			});
			setName("");
			setRestricted(false);
			setIds([]);
			onCreate(result.path);
		} catch (e) {
			setError(e instanceof Error ? e.message : "Couldn’t create channel.");
		} finally {
			setPending(false);
		}
	}
	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next) close();
			}}
		>
			<DialogContent className="sm:max-w-md">
				<form onSubmit={submit} className="flex flex-col gap-4">
					<DialogHeader>
						<DialogTitle>Create a channel</DialogTitle>
						<DialogDescription>
							{restricted
								? "Only you, the members you choose, and their connected assistants can access it."
								: "This appears for everyone after you post the first message."}
						</DialogDescription>
					</DialogHeader>
					<Field data-invalid={!!error || undefined}>
						<FieldLabel htmlFor="new-channel-name">Name</FieldLabel>
						<InputGroup>
							<InputGroupInput
								id="new-channel-name"
								autoFocus
								placeholder={restricted ? "Birthday surprise" : "weekend-plans"}
								value={name}
								maxLength={restricted ? 56 : 80}
								onChange={(event) => {
									setName(event.target.value);
									setError(undefined);
								}}
							/>
						</InputGroup>
						{error && <FieldError>{error}</FieldError>}
					</Field>
					<label
						htmlFor="new-channel-private"
						className="flex cursor-pointer items-center gap-2 text-sm"
					>
						<Checkbox
							id="new-channel-private"
							checked={restricted}
							onCheckedChange={(checked) => {
								setRestricted(checked);
								setError(undefined);
							}}
						/>
						Private channel
					</label>
					{restricted && (
						<ChannelMemberPicker
							ids={ids}
							ownerId={ownerId}
							onChange={setIds}
						/>
					)}
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							disabled={pending}
							onClick={close}
						>
							Cancel
						</Button>
						<Button type="submit" disabled={pending || !name.trim()}>
							Create
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function EditChannelAccess({
	channel,
	ownerId,
	onClose,
}: {
	channel: Channel;
	ownerId: string;
	onClose: () => void;
}) {
	const [ids, setIds] = useState<string[] | null>(null);
	const [error, setError] = useState<string>();
	const [pending, setPending] = useState(false);
	useEffect(() => {
		let current = true;
		request<{ memberIds: string[] }>(
			`/api/family/channels?members=${encodeURIComponent(channel.path)}`,
		)
			.then((result) => {
				if (current) setIds(result.memberIds.filter((id) => id !== ownerId));
			})
			.catch((e: unknown) => {
				if (current)
					setError(e instanceof Error ? e.message : "Couldn’t load access.");
			});
		return () => {
			current = false;
		};
	}, [channel.path, ownerId]);
	async function submit(event: FormEvent) {
		event.preventDefault();
		if (!ids) return;
		setPending(true);
		try {
			await request("/api/family/channels", {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: channel.path, memberIds: ids }),
			});
			onClose();
		} catch (e) {
			setError(e instanceof Error ? e.message : "Couldn’t save access.");
		} finally {
			setPending(false);
		}
	}
	return (
		<Dialog
			open
			onOpenChange={(next) => {
				if (!next && !pending) onClose();
			}}
		>
			<DialogContent className="sm:max-w-md">
				<form className="flex flex-col gap-4" onSubmit={submit}>
					<DialogHeader>
						<DialogTitle>Access to {channel.name}</DialogTitle>
						<DialogDescription>
							You keep access as the owner. Removing a member also removes
							access for their assistants.
						</DialogDescription>
					</DialogHeader>
					{error && <FieldError>{error}</FieldError>}
					{!ids && !error && <Skeleton className="h-24 rounded-xl" />}
					{ids && (
						<ChannelMemberPicker
							ids={ids}
							ownerId={ownerId}
							onChange={setIds}
						/>
					)}
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							disabled={pending}
							onClick={onClose}
						>
							Cancel
						</Button>
						<Button type="submit" disabled={pending || !ids}>
							Save access
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
