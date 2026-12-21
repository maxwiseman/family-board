"use client";

import {
	Avatar,
	AvatarFallback,
	AvatarImage,
} from "@family-board/ui/components/avatar";
import { Button } from "@family-board/ui/components/button";
import { Message, MessageContent } from "@family-board/ui/components/message";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@family-board/ui/components/tooltip";
import { cn } from "@family-board/ui/lib/utils";
import { ListTodo, Pencil, Reply } from "lucide-react";
import { type FormEvent, useState } from "react";

import { agentColorCss } from "@/lib/agent-color";

import { AgentAvatar } from "./agent-avatar";
import { MessageAttachments } from "./attachments";
import {
	agentColor,
	agentLabel,
	type Message as BoardMessage,
	formatTime,
	initials,
	invalidateBoard,
	isChannelFeed,
	request,
} from "./board-api";
import { MessageMarkdown } from "./message-markdown";
import {
	ReactionBadges,
	ReactionPicker,
	useMessageReactions,
} from "./message-reactions";
import { TaskBadge } from "./tasks";

function SenderAvatar({ message }: { message: BoardMessage }) {
	if (message.agent) {
		return (
			<AgentAvatar
				agent={message.agent}
				name={message.agentName}
				avatar={message.avatar}
				avatarCrop={message.avatarCrop}
				className="mt-0.5"
				fallbackClassName={agentColor(message.agent)}
			/>
		);
	}
	return (
		<Avatar className="mt-0.5">
			{message.avatar && <AvatarImage src={message.avatar} alt="" />}
			<AvatarFallback>{initials(message.author)}</AvatarFallback>
		</Avatar>
	);
}

export function MessageRow({
	message,
	compact = false,
	active = false,
	onOpenThread,
	onMakeTask,
}: {
	message: BoardMessage;
	/** Hide the avatar and name for consecutive messages from the same sender. */
	compact?: boolean;
	active?: boolean;
	onOpenThread?: () => void;
	/** Offered on hover for threads that aren't tasks yet. */
	onMakeTask?: () => void;
}) {
	const replies = message.replyCount ?? 0;
	const reactions = useMessageReactions(message);
	const [edit, setEdit] = useState<{ text: string; revision: number }>();
	const [saving, setSaving] = useState(false);
	const [editError, setEditError] = useState<string>();

	function closeEditor() {
		setEdit(undefined);
		setEditError(undefined);
	}

	async function saveEdit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!edit || saving || !edit.text.trim()) return;
		setSaving(true);
		setEditError(undefined);
		try {
			await request(`/api/family/threads/${encodeURIComponent(message.id)}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(edit),
			});
			invalidateBoard(
				(path) =>
					isChannelFeed(path, message.channel) ||
					path.startsWith("/api/family/threads/") ||
					path.startsWith("/api/family/tasks"),
			);
			closeEditor();
		} catch (error) {
			setEditError(
				error instanceof Error ? error.message : "Couldn’t save your edit.",
			);
		} finally {
			setSaving(false);
		}
	}

	return (
		<Message
			// Touch screens can't hover for the Reply button, so a tap on the message opens its
			// thread (taps on links, buttons, and mentions still do their own thing).
			onClick={(event) => {
				if (!onOpenThread || !window.matchMedia("(pointer: coarse)").matches)
					return;
				if (
					(event.target as HTMLElement).closest(
						"a, button, input, textarea, [role=button]",
					)
				)
					return;
				if (window.getSelection()?.toString()) return;
				onOpenThread();
			}}
			className={cn(
				"group/row hover:bg-muted/50 pointer-coarse:active:bg-muted/60 gap-3 rounded-2xl px-3 py-1.5 transition-colors focus-within:z-10 hover:z-10",
				!compact && "mt-2",
				active && "bg-muted hover:bg-muted",
			)}
		>
			{compact ? (
				<time
					dateTime={message.createdAt}
					className="text-muted-foreground w-8 shrink-0 pt-0.5 text-right text-[10px] tabular-nums opacity-0 group-hover/row:opacity-100"
				>
					{formatTime(message.createdAt).replace(/\s?[AP]M$/i, "")}
				</time>
			) : (
				<SenderAvatar message={message} />
			)}
			<MessageContent
				className={cn(
					"gap-1",
					!message.deleted &&
						(message.canEdit ? "pointer-coarse:pr-16" : "pointer-coarse:pr-9"),
				)}
			>
				{message.replyTo && (
					<div className="text-muted-foreground flex items-center gap-1 pt-1 text-xs">
						<Reply className="size-3" />
						{message.replyTo.handle
							? `In reply to @${message.replyTo.handle}`
							: "In reply to an earlier message"}
					</div>
				)}
				{!compact && (
					<div className="flex min-w-0 items-baseline gap-1.5 text-sm">
						{message.agent ? (
							<>
								<Tooltip>
									<TooltipTrigger
										render={
											<span
												className={cn(
													"truncate font-semibold",
													!message.agentColor && agentColor(message.agent),
												)}
												style={
													message.agentColor
														? { color: agentColorCss(message.agentColor) }
														: undefined
												}
											/>
										}
									>
										{message.agentName ?? agentLabel(message.agent)}
									</TooltipTrigger>
									<TooltipContent>
										{message.agentName
											? `${message.agentName} from ${agentLabel(message.agent)}`
											: agentLabel(message.agent)}
										, {message.owner}'s assistant
									</TooltipContent>
								</Tooltip>
								<span className="text-muted-foreground min-w-0 truncate">
									via {message.owner}
								</span>
							</>
						) : (
							<span className="truncate font-semibold">{message.author}</span>
						)}
						<time
							dateTime={message.createdAt}
							className="text-muted-foreground ml-1 shrink-0 text-xs"
						>
							{formatTime(message.createdAt)}
						</time>
						{message.task && (
							<span className="ml-1 shrink-0 self-center">
								<TaskBadge state={message.task.state} />
							</span>
						)}
					</div>
				)}
				{edit ? (
					<form
						className="flex flex-col items-start gap-2"
						onSubmit={saveEdit}
						onKeyDown={(event) => {
							if (event.key === "Escape" && !saving) closeEditor();
						}}
					>
						<textarea
							aria-label="Edit message text"
							className="bg-background border-input focus-visible:ring-ring w-full resize-y rounded-md border p-2 text-sm focus-visible:ring-2 focus-visible:outline-none"
							rows={3}
							maxLength={10000}
							disabled={saving}
							value={edit.text}
							onChange={(event) =>
								setEdit({ ...edit, text: event.target.value })
							}
							ref={(node) => {
								// Focus on entry only, without moving the cursor on each render.
								if (node && !node.dataset.focused) {
									node.dataset.focused = "true";
									node.focus();
									node.setSelectionRange(node.value.length, node.value.length);
								}
							}}
						/>
						{editError && (
							<p role="alert" className="text-destructive text-xs">
								{editError}
							</p>
						)}
						<div className="flex gap-2">
							<Button
								type="submit"
								size="xs"
								disabled={saving || !edit.text.trim()}
							>
								{saving ? "Saving…" : "Save"}
							</Button>
							<Button
								type="button"
								size="xs"
								variant="ghost"
								disabled={saving}
								onClick={closeEditor}
							>
								Cancel
							</Button>
						</div>
					</form>
				) : (
					<>
						{message.deleted ? (
							<p className="text-muted-foreground italic">
								{message.text || "This message was deleted."}
							</p>
						) : (
							message.text && (
								<MessageMarkdown
									text={message.text}
									mentions={message.mentions}
								/>
							)
						)}
						{message.editedAt && (
							<span className="text-muted-foreground text-xs">(edited)</span>
						)}
					</>
				)}
				<MessageAttachments attachments={message.attachments ?? []} />
				<ReactionBadges {...reactions} />
				{onOpenThread && replies > 0 && (
					<div className="pt-1">
						<Button variant="secondary" size="xs" onClick={onOpenThread}>
							{replies === 1 ? "1 reply" : `${replies} replies`}
						</Button>
					</div>
				)}
			</MessageContent>
			{(!message.deleted || onOpenThread || onMakeTask) && (
				<div className="bg-popover pointer-events-none absolute top-0 right-2 z-10 flex -translate-y-1/2 items-center gap-0.5 rounded-xl border p-0.5 opacity-0 shadow-sm transition-opacity group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100 group-hover/row:pointer-events-auto group-hover/row:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:top-1 pointer-coarse:translate-y-0 pointer-coarse:opacity-100">
					{!message.deleted && <ReactionPicker {...reactions} />}
					{message.canEdit && typeof message.revision === "number" && !edit && (
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label="Edit message"
							title="Edit message"
							onClick={() => {
								if (message.revision !== undefined)
									setEdit({ text: message.text, revision: message.revision });
							}}
						>
							<Pencil />
						</Button>
					)}
					{onOpenThread && (
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label="Reply"
							title="Reply"
							className="pointer-coarse:hidden"
							onClick={onOpenThread}
						>
							<Reply />
						</Button>
					)}
					{onMakeTask && (
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label="Make task"
							title="Make task"
							className="pointer-coarse:hidden"
							onClick={onMakeTask}
						>
							<ListTodo />
						</Button>
					)}
				</div>
			)}
		</Message>
	);
}
