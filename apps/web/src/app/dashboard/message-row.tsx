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
import { Bot, ListTodo } from "lucide-react";
import type { ReactNode } from "react";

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

const MENTION = /@\[([^\]\s]+)\]/g;

/** Message text with `@[actor-id]` mentions shown as names. */
function MessageText({
	text,
	mentions = {},
}: {
	text: string;
	mentions?: BoardMessage["mentions"];
}) {
	const parts: ReactNode[] = [];
	let last = 0;
	for (const match of text.matchAll(MENTION)) {
		const who = mentions[match[1] ?? ""];
		if (!who) continue;
		parts.push(text.slice(last, match.index));
		parts.push(
			<span
				key={match.index}
				title={
					who.agent
						? `${who.displayName ? `${who.displayName} (${agentLabel(who.name)})` : agentLabel(who.name)} via ${who.owner}`
						: who.name
				}
				className="bg-sidebar-primary/15 text-sidebar-primary rounded-md px-1 font-medium"
			>
				@{who.agent ? (who.displayName ?? agentLabel(who.name)) : who.name}
			</span>,
		);
		last = (match.index ?? 0) + match[0].length;
	}
	parts.push(text.slice(last));
	return <>{parts}</>;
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

	return (
		<Message
			className={cn(
				"group/row hover:bg-muted/50 gap-3 rounded-2xl px-3 py-1.5 transition-colors",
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
			<MessageContent className="gap-1">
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
					<p className="leading-relaxed whitespace-pre-wrap">
						<MessageText text={message.text} mentions={message.mentions} />
					</p>
				)}
				<MessageAttachments attachments={message.attachments ?? []} />
				{onOpenThread && replies > 0 && (
					<div className="pt-1">
						<Button variant="secondary" size="xs" onClick={onOpenThread}>
							{replies === 1 ? "1 reply" : `${replies} replies`}
						</Button>
					</div>
				)}
			</MessageContent>
			{((onOpenThread && replies === 0) || onMakeTask) && (
				<div className="absolute top-1.5 right-3 flex gap-1 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
					{onMakeTask && (
						<Button variant="secondary" size="xs" onClick={onMakeTask}>
							<ListTodo data-icon="inline-start" />
							Make task
						</Button>
					)}
					{onOpenThread && replies === 0 && (
						<Button variant="secondary" size="xs" onClick={onOpenThread}>
							Reply
						</Button>
					)}
				</div>
			)}
		</Message>
	);
}
