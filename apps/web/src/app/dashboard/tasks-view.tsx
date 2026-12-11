"use client";

import {
	Avatar,
	AvatarFallback,
	AvatarImage,
} from "@family-board/ui/components/avatar";
import { Badge } from "@family-board/ui/components/badge";
import { Button } from "@family-board/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@family-board/ui/components/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@family-board/ui/components/dropdown-menu";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from "@family-board/ui/components/empty";
import {
	Field,
	FieldError,
	FieldGroup,
	FieldLabel,
} from "@family-board/ui/components/field";
import { Skeleton } from "@family-board/ui/components/skeleton";
import { Spinner } from "@family-board/ui/components/spinner";
import { Textarea } from "@family-board/ui/components/textarea";
import { cn } from "@family-board/ui/lib/utils";
import {
	Bot,
	ChevronDown,
	Hash,
	ListTodo,
	MessageSquare,
	Plus,
} from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";

import {
	agentLogo,
	initials,
	invalidateBoard,
	logoPadding,
	type Message,
	request,
} from "./board-api";
import { actorLabel, TASK_COLUMNS, TaskBadge } from "./tasks";

/** A kanban board of every task across channels; click a card to open its thread. */
export function TasksView({
	tasks,
	loading,
	error,
	channels,
	selected,
	onOpenTask,
}: {
	tasks: Message[];
	loading: boolean;
	error?: string;
	channels: string[];
	selected: string | null;
	onOpenTask: (id: string) => void;
}) {
	const [channel, setChannel] = useState<string>("");
	const [creating, setCreating] = useState(false);

	const columns = useMemo(() => {
		const visible = tasks.filter(
			(task) =>
				task.task &&
				task.task.state !== "canceled" &&
				(!channel || task.channel === channel),
		);
		return TASK_COLUMNS.map((column) => ({
			...column,
			tasks: visible
				.filter((task) =>
					(column.states as readonly string[]).includes(task.task?.state ?? ""),
				)
				// Newest first, so recent work is at the top of each column.
				.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
		}));
	}, [tasks, channel]);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pb-3">
				<DropdownMenu>
					<DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
						<Hash data-icon="inline-start" />
						{channel || "All channels"}
						<ChevronDown data-icon="inline-end" />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start">
						<DropdownMenuGroup>
							<DropdownMenuRadioGroup
								value={channel}
								onValueChange={(value) => setChannel(String(value))}
							>
								<DropdownMenuRadioItem value="">
									All channels
								</DropdownMenuRadioItem>
								{channels.map((path) => (
									<DropdownMenuRadioItem key={path} value={path}>
										#{path}
									</DropdownMenuRadioItem>
								))}
							</DropdownMenuRadioGroup>
						</DropdownMenuGroup>
					</DropdownMenuContent>
				</DropdownMenu>
				<Button size="sm" className="ml-auto" onClick={() => setCreating(true)}>
					<Plus data-icon="inline-start" />
					New task
				</Button>
			</div>
			{error && (
				<p role="alert" className="text-destructive px-4 pb-2 text-sm">
					{error}
				</p>
			)}
			<div className="flex min-h-0 flex-1 gap-3 overflow-x-auto px-4 pb-4">
				{columns.map((column) => (
					<section
						key={column.key}
						aria-label={column.title}
						// Share the width evenly, but never narrower than 16rem: past that the board scrolls.
						className="bg-muted/50 flex min-h-0 min-w-64 flex-1 flex-col rounded-2xl"
					>
						<header className="flex items-center gap-2 px-3 pt-3 pb-1 text-sm font-medium">
							{column.title}
							<Badge variant="secondary">{column.tasks.length}</Badge>
						</header>
						<div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 pt-1.5">
							{loading ? (
								<>
									<Skeleton className="h-24 w-full rounded-xl" />
									<Skeleton className="h-24 w-full rounded-xl" />
								</>
							) : column.tasks.length === 0 ? (
								<p className="text-muted-foreground px-1 py-6 text-center text-xs">
									Nothing here
								</p>
							) : (
								column.tasks.map((task) => (
									<TaskCard
										key={task.id}
										task={task}
										active={selected === task.id}
										onOpen={() => onOpenTask(task.id)}
									/>
								))
							)}
						</div>
					</section>
				))}
			</div>
			{!loading && !error && tasks.length === 0 && (
				<Empty className="absolute inset-0 m-auto h-fit">
					<EmptyHeader>
						<EmptyMedia variant="icon">
							<ListTodo />
						</EmptyMedia>
						<EmptyTitle>No tasks yet</EmptyTitle>
						<EmptyDescription>
							Start one here, or turn any thread into a task.
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			)}
			<NewTaskDialog
				open={creating}
				onOpenChange={setCreating}
				channels={channels}
				defaultChannel={channel || "general"}
			/>
		</div>
	);
}

function TaskCard({
	task,
	active,
	onOpen,
}: {
	task: Message;
	active: boolean;
	onOpen: () => void;
}) {
	const info = task.task;
	if (!info) return null;
	// Who it's with: whoever holds it now, else who it's for, else who made it.
	const person = info.claim?.actor ?? info.for ?? info.by ?? info.owner;
	const logo = person?.agent ? agentLogo(person.name) : null;
	return (
		<button
			type="button"
			onClick={onOpen}
			aria-current={active || undefined}
			className={cn(
				"bg-card ring-foreground/5 hover:ring-foreground/15 dark:ring-foreground/10 flex flex-col gap-2 rounded-xl p-3 text-left text-sm shadow-xs ring-1 transition-colors",
				active && "ring-primary/60 hover:ring-primary/60 ring-2",
			)}
		>
			<p className="line-clamp-3 leading-snug font-medium">
				{task.text || "Untitled task"}
			</p>
			{info.blocked && (
				<p className="text-muted-foreground line-clamp-2 text-xs">
					{info.blocked.reason}
				</p>
			)}
			{info.result && (
				<p className="text-muted-foreground line-clamp-2 text-xs">
					{info.result}
				</p>
			)}
			<div className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
				{info.state === "waiting" || info.state === "failed" ? (
					<TaskBadge state={info.state} />
				) : null}
				<span className="flex items-center gap-0.5">
					<Hash className="size-3" />
					{task.channel}
				</span>
				{(task.replyCount ?? 0) > 0 && (
					<span className="flex items-center gap-1">
						<MessageSquare className="size-3" />
						{task.replyCount}
					</span>
				)}
				{person && (
					<span className="ml-auto flex min-w-0 items-center gap-1.5">
						<span className="truncate">{actorLabel(person)}</span>
						<Avatar size="sm">
							{logo && (
								<AvatarImage
									src={logo}
									alt=""
									className={logoPadding(logo, "p-0.5")}
								/>
							)}
							<AvatarFallback>
								{person.agent ? (
									<Bot className="size-3" />
								) : (
									initials(person.name)
								)}
							</AvatarFallback>
						</Avatar>
					</span>
				)}
			</div>
		</button>
	);
}

function NewTaskDialog({
	open,
	onOpenChange,
	channels,
	defaultChannel,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	channels: string[];
	defaultChannel: string;
}) {
	const [text, setText] = useState("");
	const [channel, setChannel] = useState(defaultChannel);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string>();

	async function submit(event: FormEvent) {
		event.preventDefault();
		if (!text.trim()) return;
		setSaving(true);
		setError(undefined);
		try {
			await request("/api/family/tasks", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ channel, text: text.trim() }),
			});
			invalidateBoard(
				(path) =>
					path.startsWith("/api/family/tasks") ||
					path === `/api/family/threads?channel=${encodeURIComponent(channel)}`,
			);
			setText("");
			onOpenChange(false);
		} catch (reason) {
			setError(
				reason instanceof Error ? reason.message : "Couldn't add the task.",
			);
		} finally {
			setSaving(false);
		}
	}

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (next) setChannel(defaultChannel);
				onOpenChange(next);
			}}
		>
			<DialogContent className="sm:max-w-md">
				<form onSubmit={submit} className="flex flex-col gap-6">
					<DialogHeader>
						<DialogTitle>New task</DialogTitle>
						<DialogDescription>
							It's posted in the channel as a thread, so anyone (or any agent)
							can pick it up.
						</DialogDescription>
					</DialogHeader>
					<FieldGroup>
						<Field data-invalid={!!error || undefined}>
							<FieldLabel htmlFor="task-text">What needs doing?</FieldLabel>
							<Textarea
								id="task-text"
								value={text}
								maxLength={10000}
								placeholder="Pick up groceries for Sunday tacos"
								aria-invalid={!!error || undefined}
								onChange={(event) => setText(event.target.value)}
							/>
							{error && <FieldError>{error}</FieldError>}
						</Field>
						<Field>
							<FieldLabel>Channel</FieldLabel>
							<DropdownMenu>
								<DropdownMenuTrigger
									render={
										<Button
											type="button"
											variant="outline"
											className="justify-start"
										/>
									}
								>
									<Hash data-icon="inline-start" />
									{channel}
									<ChevronDown data-icon="inline-end" className="ml-auto" />
								</DropdownMenuTrigger>
								<DropdownMenuContent align="start">
									<DropdownMenuGroup>
										<DropdownMenuRadioGroup
											value={channel}
											onValueChange={(value) => setChannel(String(value))}
										>
											{channels.map((path) => (
												<DropdownMenuRadioItem key={path} value={path}>
													#{path}
												</DropdownMenuRadioItem>
											))}
										</DropdownMenuRadioGroup>
									</DropdownMenuGroup>
								</DropdownMenuContent>
							</DropdownMenu>
						</Field>
					</FieldGroup>
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
						>
							Cancel
						</Button>
						<Button type="submit" disabled={!text.trim() || saving}>
							{saving && <Spinner data-icon="inline-start" />}
							Add task
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
