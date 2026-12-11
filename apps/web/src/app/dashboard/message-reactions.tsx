"use client";

import { Button } from "@family-board/ui/components/button";
import {
	Popover,
	PopoverContent,
	PopoverTitle,
	PopoverTrigger,
} from "@family-board/ui/components/popover";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@family-board/ui/components/tooltip";
import { SmilePlus } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { toast } from "sonner";
import { emojiFor, REACTION_OPTIONS } from "@/lib/reactions";
import { invalidateBoard, type Message, request } from "./board-api";

const EmojiPicker = dynamic(() => import("emoji-picker-react"), {
	ssr: false,
	loading: () => (
		<p className="text-muted-foreground p-4 text-sm">Loading emoji…</p>
	),
});

export function useMessageReactions(message: Message) {
	const [pending, setPending] = useState(false);
	const reactions = message.reactions ?? [];
	async function change(kind: string, remove: boolean) {
		setPending(true);
		try {
			await request(
				`/api/family/threads/${encodeURIComponent(message.id)}/reactions`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ emoji: kind, remove }),
				},
			);
			invalidateBoard(
				(path) =>
					path ===
						`/api/family/threads?channel=${encodeURIComponent(message.channel)}` ||
					path.startsWith("/api/family/threads/"),
			);
		} finally {
			setPending(false);
		}
	}

	function toggle(kind: string) {
		void change(
			kind,
			reactions.some((reaction) => reaction.kind === kind && reaction.mine),
		).catch((error: unknown) =>
			toast.error(
				error instanceof Error ? error.message : "Couldn’t update reaction.",
			),
		);
	}

	return { pending, reactions, change, toggle };
}

type ReactionControls = ReturnType<typeof useMessageReactions>;

export function ReactionBadges({
	pending,
	reactions,
	toggle,
}: ReactionControls) {
	if (!reactions.length) return null;
	return (
		<div className="flex flex-wrap items-center gap-1">
			{reactions.map((reaction) => {
				const emoji = reaction.emoji ?? emojiFor(reaction.kind);
				const label =
					REACTION_OPTIONS.find(({ kind }) => kind === reaction.kind)?.label ??
					emoji;
				const names = reaction.names.join(", ");
				return (
					<Tooltip key={reaction.kind}>
						<TooltipTrigger
							render={
								<Button
									type="button"
									size="xs"
									variant={reaction.mine ? "default" : "outline"}
									aria-label={`${label}: ${names}`}
									aria-pressed={reaction.mine}
									disabled={pending}
									onClick={() => toggle(reaction.kind)}
								/>
							}
						>
							<span aria-hidden="true">{emoji}</span>
							{reaction.names.length}
						</TooltipTrigger>
						<TooltipContent className="wrap-anywhere">{names}</TooltipContent>
					</Tooltip>
				);
			})}
		</div>
	);
}

export function ReactionPicker({
	pending,
	reactions,
	toggle,
}: ReactionControls) {
	const [open, setOpen] = useState(false);
	const quick = REACTION_OPTIONS.filter(
		({ kind }) => kind === "thumbs_up" || kind === "heart" || kind === "😂",
	);
	return (
		<>
			{quick.map(({ kind, emoji, label }) => (
				<Button
					key={kind}
					type="button"
					size="icon-sm"
					variant="ghost"
					className="aria-pressed:bg-accent text-base pointer-coarse:hidden"
					title={label}
					aria-label={label}
					aria-pressed={reactions.some(
						(reaction) => reaction.kind === kind && reaction.mine,
					)}
					disabled={pending}
					onClick={() => toggle(kind)}
				>
					<span aria-hidden="true">{emoji}</span>
				</Button>
			))}
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger
					render={<Button size="icon-sm" variant="ghost" />}
					aria-label="Choose emoji reaction"
					title="Choose emoji"
					disabled={pending}
				>
					<SmilePlus />
				</PopoverTrigger>
				<PopoverContent className="w-[min(22rem,calc(100vw-1rem))] overflow-hidden">
					<PopoverTitle className="sr-only">Choose emoji reaction</PopoverTitle>
					{open && (
						<EmojiPicker
							className="board-emoji-picker"
							cssLayer="epr"
							emojiStyle="native"
							width="100%"
							height="min(24rem, 55vh)"
							labels={{
								searchLabel: "Search emoji",
								searchPlaceholder: "Search emoji",
							}}
							onEmojiClick={({ emoji }, event) => {
								event.stopPropagation();
								setOpen(false);
								toggle(
									REACTION_OPTIONS.find((option) => option.emoji === emoji)
										?.kind ?? emoji,
								);
							}}
						/>
					)}
					{reactions.length > 0 && (
						<details className="border-t px-3 py-2 text-xs">
							<summary className="text-muted-foreground cursor-pointer">
								Who reacted
							</summary>
							<ul className="flex max-h-24 flex-col gap-1 overflow-y-auto pt-2">
								{reactions.map(({ kind, emoji, names }) => (
									<li key={kind}>
										{emoji ?? emojiFor(kind)} {names.join(", ")}
									</li>
								))}
							</ul>
						</details>
					)}
				</PopoverContent>
			</Popover>
		</>
	);
}
