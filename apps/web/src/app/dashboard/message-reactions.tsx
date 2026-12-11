"use client";

import { Button } from "@family-board/ui/components/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@family-board/ui/components/dropdown-menu";
import { SmilePlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { REACTION_OPTIONS, type ReactionKind } from "@/lib/reactions";
import { invalidateBoard, type Message, request } from "./board-api";

export function MessageReactions({ message }: { message: Message }) {
	const [pending, setPending] = useState(false);
	const reactions = new Map(
		message.reactions?.map((reaction) => [reaction.kind, reaction]),
	);
	async function toggle(kind: ReactionKind) {
		setPending(true);
		try {
			await request(
				`/api/family/threads/${encodeURIComponent(message.id)}/reactions`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						emoji: kind,
						remove: reactions.get(kind)?.mine ?? false,
					}),
				},
			);
			invalidateBoard(
				(path) =>
					path ===
						`/api/family/threads?channel=${encodeURIComponent(message.channel)}` ||
					path.startsWith("/api/family/threads/"),
			);
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Couldn’t update reaction.",
			);
		} finally {
			setPending(false);
		}
	}
	return (
		<div className="flex flex-wrap items-center gap-1">
			{REACTION_OPTIONS.map(({ kind, emoji, label }) => {
				const reaction = reactions.get(kind);
				if (!reaction) return null;
				const names = reaction.names.join(", ");
				return (
					<Button
						key={kind}
						size="xs"
						variant={reaction.mine ? "secondary" : "outline"}
						aria-label={`${label}: ${names}`}
						aria-pressed={reaction.mine}
						title={names}
						disabled={pending}
						onClick={() => void toggle(kind)}
					>
						<span aria-hidden="true">{emoji}</span>
						{reaction.names.length}
					</Button>
				);
			})}
			<DropdownMenu>
				<DropdownMenuTrigger
					render={<Button size="icon-xs" variant="ghost" />}
					aria-label="Add or remove a reaction"
					disabled={pending}
				>
					<SmilePlus />
				</DropdownMenuTrigger>
				<DropdownMenuContent>
					{REACTION_OPTIONS.map(({ kind, emoji, label }) => {
						const reaction = reactions.get(kind);
						return (
							<DropdownMenuItem
								key={kind}
								onClick={(event) => {
									event.stopPropagation();
									void toggle(kind);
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
				</DropdownMenuContent>
			</DropdownMenu>
		</div>
	);
}
