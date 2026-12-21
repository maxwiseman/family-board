"use client";

import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@family-board/ui/components/alert-dialog";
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
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@family-board/ui/components/dropdown-menu";
import { Field, FieldLabel } from "@family-board/ui/components/field";
import { Spinner } from "@family-board/ui/components/spinner";
import { Textarea } from "@family-board/ui/components/textarea";
import { cn } from "@family-board/ui/lib/utils";
import {
	Check,
	CircleDashed,
	CircleDot,
	CircleSlash,
	Clock,
	Hand,
	RotateCcw,
	UserRound,
	X,
} from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";

import {
	agentTitle,
	invalidateBoard,
	isChannelFeed,
	type Message,
	type Person,
	request,
	type TaskActor,
	type TaskState,
	useBoardQuery,
} from "./board-api";

export const TASK_COLUMNS = [
	{ key: "todo", icon: "ready", title: "To do", states: ["waiting", "ready"] },
	{ key: "doing", icon: "claimed", title: "In progress", states: ["claimed"] },
	{
		key: "blocked",
		icon: "blocked",
		title: "Blocked",
		states: ["blocked", "failed"],
	},
	{ key: "done", icon: "completed", title: "Done", states: ["completed"] },
] as const satisfies readonly {
	key: string;
	title: string;
	/** The state whose icon and color head the column. */
	icon: TaskState;
	states: readonly TaskState[];
}[];

const STATE: Record<
	TaskState,
	{
		label: string;
		icon: typeof Check;
		/** The state's color, for a bare icon. */
		ink: string;
		/** The same color as a soft pill. */
		pill: string;
	}
> = {
	waiting: {
		label: "Waiting",
		icon: Clock,
		ink: "text-muted-foreground",
		pill: "bg-muted text-muted-foreground",
	},
	ready: {
		label: "To do",
		icon: CircleDashed,
		ink: "text-muted-foreground",
		pill: "bg-muted text-foreground",
	},
	claimed: {
		label: "In progress",
		icon: CircleDot,
		ink: "text-status-progress",
		pill: "bg-status-progress/12 text-status-progress",
	},
	blocked: {
		label: "Blocked",
		icon: Hand,
		ink: "text-status-blocked",
		pill: "bg-status-blocked/12 text-status-blocked",
	},
	completed: {
		label: "Done",
		icon: Check,
		ink: "text-status-done",
		pill: "bg-status-done/12 text-status-done",
	},
	failed: {
		label: "Failed",
		icon: X,
		ink: "text-destructive",
		pill: "bg-destructive/10 text-destructive dark:bg-destructive/20",
	},
	canceled: {
		label: "Canceled",
		icon: CircleSlash,
		ink: "text-muted-foreground",
		pill: "bg-muted text-muted-foreground",
	},
};

export function TaskBadge({ state }: { state: TaskState }) {
	const { label, icon: Icon, pill } = STATE[state];
	return (
		<Badge variant="secondary" className={pill}>
			<Icon data-icon="inline-start" />
			{label}
		</Badge>
	);
}

/** Just the state's colored icon, for headings that already name it. */
export function TaskStateIcon({ state }: { state: TaskState }) {
	const { icon: Icon, ink } = STATE[state];
	return <Icon aria-hidden className={cn("size-4 shrink-0", ink)} />;
}

export function actorLabel(actor: TaskActor | null | undefined) {
	if (!actor) return "Someone";
	return actor.agent ? agentTitle(actor) : actor.name;
}

function formatUntil(value: string) {
	return new Date(value).toLocaleTimeString(undefined, {
		hour: "numeric",
		minute: "2-digit",
	});
}

/** Reloads every view a task change can touch: the task lists and its thread. */
function invalidateTask(message: Message) {
	invalidateBoard(
		(path) =>
			path.startsWith("/api/family/tasks") ||
			path === `/api/family/threads/${encodeURIComponent(message.id)}` ||
			isChannelFeed(path, message.channel),
	);
}

/** Starts a new task, or makes an existing thread one. */
export async function makeTask(message: Message) {
	try {
		await request("/api/family/tasks", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ re: message.id }),
		});
		invalidateTask(message);
		toast.success("Made it a task");
	} catch (error) {
		toast.error(
			error instanceof Error ? error.message : "Couldn't make a task.",
		);
	}
}

export type TaskAction =
	| "complete"
	| "block"
	| "unblock"
	| "reopen"
	| "cancel"
	| "assign";
type Action = TaskAction;

/** Runs one task action on the board and reloads what it touches. Throws on failure. */
export async function runTaskAction(
	message: Message,
	action: TaskAction,
	extra: Record<string, unknown> = {},
) {
	await request(`/api/family/tasks/${encodeURIComponent(message.id)}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ action, ...extra }),
	});
	invalidateTask(message);
}

/** A task's status, who's on it, and what you can do with it: shown atop its thread. */
export function TaskDetails({ message }: { message: Message }) {
	const task = message.task;
	const [busy, setBusy] = useState<Action | null>(null);
	const [asking, setAsking] = useState<"block" | "cancel" | null>(null);
	const [reason, setReason] = useState("");
	const people = useBoardQuery<{ people: Person[] }>("/api/family/people", 0);
	if (!task) return null;

	// A task can only be assigned to its owner or the owner's own agents.
	const assignable = (people.data?.people ?? []).filter(
		(person) =>
			task.owner &&
			(person.id === task.owner.id ||
				person.id.startsWith(`${task.owner.id}+`)),
	);

	async function act(action: Action, extra: Record<string, unknown> = {}) {
		setBusy(action);
		try {
			await runTaskAction(message, action, extra);
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Couldn't update the task.",
			);
		} finally {
			setBusy(null);
		}
	}

	async function submitReason(event: FormEvent) {
		event.preventDefault();
		const action = asking;
		if (!action || (action === "block" && !reason.trim())) return;
		setAsking(null);
		await act(action, { reason: reason.trim() || "Canceled" });
		setReason("");
	}

	const open = ["waiting", "ready"].includes(task.state);
	const button = (action: Action, label: string, icon: ReactNode) => (
		<Button
			variant="outline"
			size="sm"
			disabled={busy !== null}
			onClick={() =>
				action === "block" || action === "cancel"
					? setAsking(action)
					: void act(action)
			}
		>
			{busy === action ? <Spinner data-icon="inline-start" /> : icon}
			{label}
		</Button>
	);

	return (
		<div className="flex flex-col gap-3 border-b px-5 pb-4">
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
				<TaskBadge state={task.state} />
				<span className="text-muted-foreground">
					Owned by {actorLabel(task.owner)}
				</span>
				{task.for && (
					<span className="text-muted-foreground">
						· For {actorLabel(task.for)}
					</span>
				)}
			</div>
			{task.state === "claimed" && task.claim && (
				<p className="text-muted-foreground text-sm">
					{actorLabel(task.claim.actor)} is working on it (claim runs until{" "}
					{formatUntil(task.claim.until)}).
				</p>
			)}
			{task.state === "waiting" && task.needs.length > 0 && (
				<p className="text-muted-foreground text-sm">
					Waiting on{" "}
					{task.needs.length === 1
						? "another task"
						: `${task.needs.length} other tasks`}{" "}
					to finish.
				</p>
			)}
			{task.blocked && (
				<p className="text-sm">
					<span className="font-medium">Blocked:</span> {task.blocked.reason}
				</p>
			)}
			{task.result && (
				<p className="text-sm">
					<span className="font-medium">Result:</span> {task.result}
				</p>
			)}
			{task.reason && task.state !== "blocked" && (
				<p className="text-sm">
					<span className="font-medium">
						{task.state === "failed" ? "Failed:" : "Reason:"}
					</span>{" "}
					{task.reason}
				</p>
			)}
			<div className="flex flex-wrap gap-2">
				{open &&
					button("complete", "Mark done", <Check data-icon="inline-start" />)}
				{open && button("block", "Block", <Hand data-icon="inline-start" />)}
				{task.state === "blocked" &&
					button("unblock", "Unblock", <RotateCcw data-icon="inline-start" />)}
				{task.state === "failed" &&
					button("reopen", "Reopen", <RotateCcw data-icon="inline-start" />)}
				{(open || task.state === "blocked") && assignable.length > 0 && (
					<DropdownMenu>
						<DropdownMenuTrigger
							render={
								<Button variant="outline" size="sm" disabled={busy !== null} />
							}
						>
							{busy === "assign" ? (
								<Spinner data-icon="inline-start" />
							) : (
								<UserRound data-icon="inline-start" />
							)}
							Assign
						</DropdownMenuTrigger>
						<DropdownMenuContent align="start" className="min-w-52">
							<DropdownMenuGroup>
								<DropdownMenuLabel>Who should do it?</DropdownMenuLabel>
								<DropdownMenuRadioGroup
									value={task.for?.id ?? ""}
									onValueChange={(value) =>
										void act("assign", { for: value ? String(value) : null })
									}
								>
									<DropdownMenuRadioItem value="">Anyone</DropdownMenuRadioItem>
									{assignable.map((person) => (
										<DropdownMenuRadioItem key={person.id} value={person.id}>
											{person.agent
												? agentTitle({ ...person, name: person.agent })
												: person.name}
										</DropdownMenuRadioItem>
									))}
								</DropdownMenuRadioGroup>
							</DropdownMenuGroup>
						</DropdownMenuContent>
					</DropdownMenu>
				)}
				{(open || ["blocked", "failed", "claimed"].includes(task.state)) &&
					button(
						"cancel",
						"Cancel task",
						<CircleSlash data-icon="inline-start" />,
					)}
			</div>
			<Dialog
				open={asking === "block"}
				onOpenChange={(next) => !next && setAsking(null)}
			>
				<DialogContent className="sm:max-w-md">
					<form onSubmit={submitReason} className="flex flex-col gap-6">
						<DialogHeader>
							<DialogTitle>Block this task</DialogTitle>
							<DialogDescription>
								Say what it's waiting on, so whoever picks it up next knows.
							</DialogDescription>
						</DialogHeader>
						<Field>
							<FieldLabel htmlFor="block-reason">Reason</FieldLabel>
							<Textarea
								id="block-reason"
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
								onClick={() => setAsking(null)}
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
			<AlertDialog
				open={asking === "cancel"}
				onOpenChange={(next) => !next && setAsking(null)}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Cancel this task?</AlertDialogTitle>
						<AlertDialogDescription>
							It leaves the board for good, though its thread stays. This can't
							be undone.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Keep it</AlertDialogCancel>
						<AlertDialogAction
							variant="destructive"
							onClick={() => {
								setAsking(null);
								void act("cancel", { reason: "Canceled" });
							}}
						>
							Cancel task
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}
