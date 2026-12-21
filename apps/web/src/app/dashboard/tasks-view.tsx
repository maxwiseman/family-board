"use client";

import {
	DndContext,
	type DragEndEvent,
	DragOverlay,
	KeyboardSensor,
	PointerSensor,
	TouchSensor,
	useDraggable,
	useDroppable,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	Avatar,
	AvatarFallback,
	AvatarImage,
} from "@family-board/ui/components/avatar";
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
import { Bot, ChevronDown, ListTodo, MessageSquare, Plus } from "lucide-react";
import {
	type FormEvent,
	type HTMLAttributes,
	type ReactNode,
	type Ref,
	useEffect,
	useId,
	useMemo,
	useState,
} from "react";
import { toast } from "sonner";

import {
	agentLogo,
	channelLabel,
	initials,
	invalidateBoard,
	isChannelFeed,
	logoPadding,
	type Message,
	request,
} from "./board-api";
import { FittingText, wordPrefixes } from "./fitting-text";
import { messagePlainText } from "./message-markdown";
import {
	actorLabel,
	runTaskAction,
	TASK_COLUMNS,
	type TaskAction,
	TaskBadge,
	TaskStateIcon,
} from "./tasks";

type ColumnKey = (typeof TASK_COLUMNS)[number]["key"];

/**
 * What dropping a task in a column means on the board, as the actions to run in order, or why
 * it can't move there. "In progress" belongs to whoever has claimed the task (an agent's lease),
 * so people can't drag into or out of it, and the board can only reopen failed tasks, not done ones.
 */
function planMove(
	task: Message,
	to: ColumnKey,
): { actions: TaskAction[]; needsReason?: true } | { error: string } {
	const state = task.task?.state;
	if (!state) return { error: "That isn't a task." };
	if (to === "doing") {
		return {
			error:
				"In progress is for whoever's working on it. Assign it to an agent and it moves when they pick it up.",
		};
	}
	if (state === "claimed") {
		return {
			error: `${actorLabel(task.task?.claim?.actor)} is working on this right now.`,
		};
	}
	if (state === "completed") {
		return { error: "Done tasks can't be reopened. Start a new task instead." };
	}
	if (state === "waiting" && to === "done") {
		return { error: "This task is waiting on another task to finish first." };
	}
	const unstick: TaskAction[] =
		state === "blocked" ? ["unblock"] : state === "failed" ? ["reopen"] : [];
	if (to === "todo") return { actions: unstick };
	if (to === "done") return { actions: [...unstick, "complete"] };
	// to === "blocked"
	if (state === "blocked" || state === "failed") return { actions: [] };
	return { actions: ["block"], needsReason: true };
}

function columnOf(task: Message): ColumnKey | undefined {
	return TASK_COLUMNS.find((column) =>
		(column.states as readonly string[]).includes(task.task?.state ?? ""),
	)?.key;
}

/** A kanban board of every task across channels; click a card to open it, drag it to move it. */
export function TasksView({
	tasks,
	loading,
	error,
	channel,
	channels,
	channelLabels,
	selected,
	onOpenTask,
}: {
	tasks: Message[];
	loading: boolean;
	error?: string;
	/** Only this channel's tasks, or every channel's when empty. */
	channel: string;
	channels: string[];
	channelLabels: Record<string, string>;
	selected: string | null;
	onOpenTask: (id: string) => void;
}) {
	// Where a dragged card sits until the board confirms the move (optimistic).
	const [moved, setMoved] = useState<Record<string, ColumnKey>>({});
	const [dragging, setDragging] = useState<Message | null>(null);
	const dndId = useId();
	const [creating, setCreating] = useState(false);
	const [dragWidth, setDragWidth] = useState<number>();
	const [blocking, setBlocking] = useState<Message | null>(null);
	const [reason, setReason] = useState("");
	const sensors = useSensors(
		// A short drag threshold, so a plain click still opens the task.
		useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
		useSensor(TouchSensor, {
			activationConstraint: { delay: 200, tolerance: 6 },
		}),
		useSensor(KeyboardSensor),
	);

	// Fresh data from the board replaces any optimistic placement.
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset whenever tasks reload.
	useEffect(() => setMoved({}), [tasks]);

	async function move(
		task: Message,
		to: ColumnKey,
		extra: { reason?: string } = {},
	) {
		const plan = planMove(task, to);
		if ("error" in plan) {
			toast.error(plan.error);
			return;
		}
		if (plan.needsReason && !extra.reason) {
			setReason("");
			setBlocking(task);
			return;
		}
		if (plan.actions.length === 0) return;
		setMoved((current) => ({ ...current, [task.id]: to }));
		try {
			for (const action of plan.actions)
				await runTaskAction(task, action, extra);
		} catch (error) {
			setMoved(({ [task.id]: _, ...rest }) => rest);
			toast.error(
				error instanceof Error ? error.message : "Couldn't move the task.",
			);
		}
	}

	function onDragEnd(event: DragEndEvent) {
		setDragging(null);
		const task = tasks.find((t) => t.id === event.active.id);
		const to = event.over?.id as ColumnKey | undefined;
		if (!task || !to || (moved[task.id] ?? columnOf(task)) === to) return;
		void move(task, to);
	}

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
				.filter((task) => (moved[task.id] ?? columnOf(task)) === column.key)
				// Newest first, so recent work is at the top of each column.
				.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
		}));
	}, [tasks, channel, moved]);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			{error && (
				<p role="alert" className="text-destructive px-4 pb-2 text-sm">
					{error}
				</p>
			)}
			{!loading &&
			!error &&
			columns.every((column) => column.tasks.length === 0) ? (
				<Empty>
					<EmptyHeader>
						<EmptyMedia variant="icon">
							<ListTodo />
						</EmptyMedia>
						<EmptyTitle>
							{channel
								? `No tasks in ${channelLabel(channel, channelLabels)}`
								: "No tasks yet"}
						</EmptyTitle>
						<EmptyDescription>
							Add one with New task, or turn any thread into a task.
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			) : (
				<DndContext
					// A stable id, so dnd-kit's accessibility ids match between server and client.
					id={dndId}
					sensors={sensors}
					onDragStart={(event) => {
						setDragging(tasks.find((t) => t.id === event.active.id) ?? null);
						setDragWidth(event.active.rect.current.initial?.width);
					}}
					onDragCancel={() => setDragging(null)}
					onDragEnd={onDragEnd}
				>
					<div className="flex min-h-0 flex-1 snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:snap-none">
						{columns.map((column) => (
							<Column
								key={column.key}
								id={column.key}
								title={column.title}
								// Show whether the card being dragged can land here.
								dropState={
									!dragging
										? undefined
										: (moved[dragging.id] ?? columnOf(dragging)) === column.key
											? undefined
											: "error" in planMove(dragging, column.key)
												? "invalid"
												: "valid"
								}
							>
								<header className="flex h-10 shrink-0 items-center gap-2 px-3 pt-1 text-sm font-medium">
									<TaskStateIcon state={column.icon} />
									{column.title}
									<span className="text-muted-foreground font-normal tabular-nums">
										{column.tasks.length}
									</span>
									{column.key === "todo" && (
										<Button
											variant="ghost"
											size="icon-xs"
											className="ml-auto"
											aria-label="Add a task to To do"
											title="New task"
											onClick={() => setCreating(true)}
										>
											<Plus />
										</Button>
									)}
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
											<DraggableTaskCard
												key={task.id}
												task={task}
												channelName={channelLabel(task.channel, channelLabels)}
												active={selected === task.id}
												onOpen={() => onOpenTask(task.id)}
											/>
										))
									)}
								</div>
							</Column>
						))}
					</div>
					<DragOverlay dropAnimation={null}>
						{dragging ? (
							<div
								className="w-64 rotate-1 cursor-grabbing"
								style={dragWidth ? { width: dragWidth } : undefined}
							>
								<TaskCard
									task={dragging}
									channelName={channelLabel(dragging.channel, channelLabels)}
									active={false}
									onOpen={() => {}}
								/>
							</div>
						) : null}
					</DragOverlay>
				</DndContext>
			)}
			<NewTaskDialog
				open={creating}
				onOpenChange={setCreating}
				channels={channels}
				channelLabels={channelLabels}
				defaultChannel={channel || "general"}
			/>
			<Dialog
				open={!!blocking}
				onOpenChange={(open) => !open && setBlocking(null)}
			>
				<DialogContent className="sm:max-w-md">
					<form
						className="flex flex-col gap-6"
						onSubmit={(event) => {
							event.preventDefault();
							if (!blocking || !reason.trim()) return;
							const task = blocking;
							setBlocking(null);
							void move(task, "blocked", { reason: reason.trim() });
						}}
					>
						<DialogHeader>
							<DialogTitle>Block this task</DialogTitle>
							<DialogDescription>
								Say what it's waiting on, so whoever picks it up next knows.
							</DialogDescription>
						</DialogHeader>
						<Field>
							<FieldLabel htmlFor="drag-block-reason">Reason</FieldLabel>
							<Textarea
								id="drag-block-reason"
								value={reason}
								maxLength={1000}
								placeholder="Waiting on dates from Mom"
								onChange={(event) => setReason(event.target.value)}
							/>
						</Field>
						<DialogFooter>
							<Button
								type="button"
								variant="outline"
								onClick={() => setBlocking(null)}
							>
								Cancel
							</Button>
							<Button type="submit" disabled={!reason.trim()}>
								Block task
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
		</div>
	);
}

/** The task board's channel filter and New task button, shown in the panel header. */
export function TasksToolbar({
	channel,
	onChannelChange,
	channels,
	channelLabels,
}: {
	channel: string;
	onChannelChange: (channel: string) => void;
	channels: string[];
	channelLabels: Record<string, string>;
}) {
	const [creating, setCreating] = useState(false);
	return (
		<div className="ml-auto flex items-center gap-2">
			<DropdownMenu>
				<DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
					<span className="max-w-28 truncate sm:max-w-none">
						{channel ? channelLabel(channel, channelLabels) : "All channels"}
					</span>
					<ChevronDown data-icon="inline-end" />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					<DropdownMenuGroup>
						<DropdownMenuRadioGroup
							value={channel}
							onValueChange={(value) => onChannelChange(String(value))}
						>
							<DropdownMenuRadioItem value="">
								All channels
							</DropdownMenuRadioItem>
							{channels.map((path) => (
								<DropdownMenuRadioItem key={path} value={path}>
									{channelLabel(path, channelLabels)}
								</DropdownMenuRadioItem>
							))}
						</DropdownMenuRadioGroup>
					</DropdownMenuGroup>
				</DropdownMenuContent>
			</DropdownMenu>
			<Button size="sm" onClick={() => setCreating(true)} aria-label="New task">
				<Plus data-icon="inline-start" />
				<span className="max-sm:hidden">New task</span>
			</Button>
			<NewTaskDialog
				open={creating}
				onOpenChange={setCreating}
				channels={channels}
				channelLabels={channelLabels}
				defaultChannel={channel || "general"}
			/>
		</div>
	);
}

function Column({
	id,
	title,
	dropState,
	children,
}: {
	id: ColumnKey;
	title: string;
	dropState?: "valid" | "invalid";
	children: ReactNode;
}) {
	const { setNodeRef, isOver } = useDroppable({ id });
	return (
		<section
			ref={setNodeRef}
			aria-label={title}
			// Share the width evenly, but never narrower than 14rem: past that the board scrolls.
			className={cn(
				// On phones each column is most of the screen and snaps into place as you swipe.
				"bg-muted/50 flex min-h-0 min-w-[85%] flex-1 snap-start flex-col rounded-2xl ring-2 ring-transparent transition-colors ring-inset sm:min-w-56",
				dropState === "valid" && "ring-sidebar-primary/30",
				dropState === "valid" &&
					isOver &&
					"bg-sidebar-primary/10 ring-sidebar-primary/80",
				dropState === "invalid" && "opacity-50",
			)}
		>
			{children}
		</section>
	);
}

function DraggableTaskCard(props: {
	task: Message;
	channelName: string;
	active: boolean;
	onOpen: () => void;
}) {
	const { setNodeRef, listeners, attributes, isDragging } = useDraggable({
		id: props.task.id,
	});
	return (
		<TaskCard
			{...props}
			ref={setNodeRef}
			dragProps={{ ...listeners, ...attributes }}
			// The overlay follows the pointer; leave a faint placeholder behind.
			className={cn("touch-manipulation", isDragging && "opacity-30")}
		/>
	);
}

function TaskCard({
	task,
	channelName,
	active,
	onOpen,
	ref,
	dragProps,
	className,
}: {
	task: Message;
	channelName: string;
	active: boolean;
	onOpen: () => void;
	ref?: Ref<HTMLButtonElement>;
	/** dnd-kit's listeners and attributes, applied to the card itself. */
	dragProps?: HTMLAttributes<HTMLButtonElement>;
	className?: string;
}) {
	const info = task.task;
	if (!info) return null;
	// Who it's with: whoever holds it now, else who it's for, else who made it.
	const person = info.claim?.actor ?? info.for ?? info.by ?? info.owner;
	const logo = person?.agent
		? agentLogo(person.name, person.displayName)
		: null;
	return (
		<button
			ref={ref}
			{...dragProps}
			type="button"
			onClick={onOpen}
			aria-current={active || undefined}
			className={cn(
				className,
				"bg-card ring-foreground/5 hover:ring-foreground/15 dark:ring-foreground/10 flex w-full flex-col gap-2 rounded-xl p-3 text-left text-sm shadow-xs ring-1 transition-colors",
				active && "ring-primary/60 hover:ring-primary/60 ring-2",
			)}
		>
			<p className="line-clamp-3 leading-snug font-medium">
				{messagePlainText(task.text, task.mentions) || "Untitled task"}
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
			{/* One line: channel and replies keep their size; the person's name gives way. */}
			<div className="text-muted-foreground flex items-center gap-1.5 text-xs">
				{info.state === "waiting" || info.state === "failed" ? (
					<TaskBadge state={info.state} />
				) : null}
				<span className="max-w-[55%] shrink-0 truncate">{channelName}</span>
				{(task.replyCount ?? 0) > 0 && (
					<span className="flex shrink-0 items-center gap-1">
						<MessageSquare className="size-3" />
						{task.replyCount}
					</span>
				)}
				{person && (
					<span className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
						<FittingText
							className="text-right"
							// Longest first: "Claude via Max Wiseman", then (the icon says it's
							// Claude) "Max Wiseman", then "Max".
							candidates={
								person.agent
									? [actorLabel(person), ...wordPrefixes(person.owner ?? "")]
									: wordPrefixes(person.name)
							}
						/>
						<Avatar size="sm" className="shrink-0">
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
	channelLabels,
	defaultChannel,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	channels: string[];
	channelLabels: Record<string, string>;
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
					path.startsWith("/api/family/tasks") || isChannelFeed(path, channel),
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
									{channelLabel(channel, channelLabels)}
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
													{channelLabel(path, channelLabels)}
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
