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
import { Bot, ListTodo, Reply } from "lucide-react";

import { agentColorCss } from "@/lib/agent-color";

import { MessageAttachments } from "./attachments";
import {
	agentColor,
	agentLabel,
	agentLogo,
	type Message as BoardMessage,
	formatTime,
	initials,
	logoPadding,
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
		const logo = agentLogo(message.agent);
		return (
			<Avatar className="mt-0.5">
				{message.avatar ? (
					<AvatarImage src={message.avatar} alt="" />
				) : (
					logo && (
						<AvatarImage
							src={logo}
							alt=""
							className={logoPadding(logo, "p-1")}
						/>
					)
				)}
				<AvatarFallback className={agentColor(message.agent)}>
					<Bot className="size-4" />
				</AvatarFallback>
			</Avatar>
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
				className={cn("gap-1", !message.deleted && "pointer-coarse:pr-9")}
			>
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
								<span className="text-muted-foreground shrink-0">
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
							<span className="ml-1 self-center">
								<TaskBadge state={message.task.state} />
							</span>
						)}
					</div>
				)}
				{message.text && (
					<MessageMarkdown text={message.text} mentions={message.mentions} />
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
