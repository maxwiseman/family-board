"use client";

import { Button } from "@family-board/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@family-board/ui/components/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@family-board/ui/components/dropdown-menu";
import { Input } from "@family-board/ui/components/input";
import { SmilePlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { emojiFor, REACTION_OPTIONS } from "@/lib/reactions";
import { invalidateBoard, type Message, request } from "./board-api";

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
					<Button
						key={reaction.kind}
						size="xs"
						variant={reaction.mine ? "secondary" : "outline"}
						aria-label={`${label}: ${names}`}
						aria-pressed={reaction.mine}
						title={names}
						disabled={pending}
						onClick={() => toggle(reaction.kind)}
					>
						<span aria-hidden="true">{emoji}</span>
						{reaction.names.length}
					</Button>
				);
			})}
		</div>
	);
}

export function ReactionPicker({
	pending,
	reactions,
	toggle,
	change,
}: ReactionControls) {
	const [customOpen, setCustomOpen] = useState(false);
	const [custom, setCustom] = useState("");
	const [error, setError] = useState("");
	const options = [
		...REACTION_OPTIONS,
		...reactions
			.filter(
				(reaction) =>
					!REACTION_OPTIONS.some(({ kind }) => kind === reaction.kind),
			)
			.map(({ kind, emoji }) => ({
				kind,
				emoji: emoji ?? emojiFor(kind),
				label: emoji ?? emojiFor(kind),
			})),
	];
	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger
					render={<Button size="icon-sm" variant="ghost" />}
					aria-label="Add or remove a reaction"
					title="Add reaction"
					disabled={pending}
				>
					<SmilePlus />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					{options.map(({ kind, emoji, label }) => {
						const reaction = reactions.find((r) => r.kind === kind);
						return (
							<DropdownMenuItem
								key={kind}
								onClick={(event) => {
									event.stopPropagation();
									toggle(kind);
								}}
							>
								<span aria-hidden="true">{emoji}</span>
								<span className="flex min-w-0 flex-col">
									<span>
										{reaction?.mine ? "Remove" : "Add"} {label.toLowerCase()}
									</span>
									{reaction && (
										<span className="text-muted-foreground text-xs">
											{reaction.names.join(", ")}
										</span>
									)}
								</span>
							</DropdownMenuItem>
						);
					})}
					<DropdownMenuItem
						onClick={(event) => {
							event.stopPropagation();
							setCustom("");
							setError("");
							setCustomOpen(true);
						}}
					>
						Choose another emoji…
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<Dialog open={customOpen} onOpenChange={setCustomOpen}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Add an emoji reaction</DialogTitle>
						<DialogDescription>
							Use your device’s emoji keyboard or paste one emoji.
						</DialogDescription>
					</DialogHeader>
					<form
						className="flex flex-col gap-2"
						onSubmit={async (event) => {
							event.preventDefault();
							event.stopPropagation();
							setError("");
							try {
								await change(custom, false);
								setCustomOpen(false);
							} catch (error) {
								setError(
									error instanceof Error
										? error.message
										: "Couldn’t add reaction.",
								);
							}
						}}
					>
						<Input
							aria-label="Emoji"
							placeholder="🙂"
							value={custom}
							maxLength={64}
							onChange={(event) => setCustom(event.target.value)}
						/>
						{error && (
							<p role="alert" className="text-destructive text-xs">
								{error}
							</p>
						)}
						<Button type="submit" disabled={pending || !custom.trim()}>
							Add reaction
						</Button>
					</form>
				</DialogContent>
			</Dialog>
		</>
	);
}
