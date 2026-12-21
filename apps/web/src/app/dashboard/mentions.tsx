"use client";

import {
	Avatar,
	AvatarFallback,
	AvatarImage,
} from "@family-board/ui/components/avatar";
import { cn } from "@family-board/ui/lib/utils";
import { type KeyboardEvent, type RefObject, useMemo, useState } from "react";

import { AgentAvatar } from "./agent-avatar";
import { agentLabel, initials, type Person, useBoardQuery } from "./board-api";

/** The `@query` being typed right before the caret, if any. */
function activeQuery(text: string, caret: number) {
	const match = /(?:^|\s)@([\p{L}\p{N}._/-]*)$/u.exec(text.slice(0, caret));
	if (!match) return null;
	const query = match[1] ?? "";
	return { query, start: caret - query.length - 1 };
}

/**
 * @mention autocomplete for a textarea: tracks the `@query` at the caret, offers matching
 * people and agents, and inserts their board handle, which the board turns into a mention.
 */
export function useMentions({
	textarea,
	dmParticipants,
	text,
	setText,
}: {
	dmParticipants?: string[];
	textarea: RefObject<HTMLTextAreaElement | null>;
	text: string;
	setText: (text: string) => void;
}) {
	const [caret, setCaret] = useState(0);
	const [highlight, setHighlight] = useState(0);
	const [dismissed, setDismissed] = useState<number | null>(null);
	const active = activeQuery(text, caret);
	const query = useBoardQuery<{ people: Person[] }>("/api/family/people", 0);

	const people = useMemo(() => {
		const all = query.data?.people ?? [];
		return dmParticipants
			? all.filter((p) => dmParticipants.includes(p.id.split("+", 1)[0] ?? ""))
			: all;
	}, [query.data, dmParticipants]);

	const matches = useMemo(() => {
		if (!active) return [];
		const needle = active.query.toLocaleLowerCase();
		return people
			.filter((person) =>
				`${person.name} ${person.handle} ${person.agent ? agentLabel(person.agent) : ""}`
					.toLocaleLowerCase()
					.includes(needle),
			)
			.sort((a, b) => Number(!!a.agent) - Number(!!b.agent))
			.slice(0, 6);
	}, [active, people]);

	const open = !!active && matches.length > 0 && dismissed !== active.start;

	function pick(person: Person) {
		if (!active) return;
		const before = text.slice(0, active.start);
		const after = text.slice(caret);
		const insert = `@${person.handle} `;
		setText(before + insert + after);
		const position = before.length + insert.length;
		setCaret(position);
		requestAnimationFrame(() => {
			textarea.current?.focus();
			textarea.current?.setSelectionRange(position, position);
		});
	}

	return {
		people,
		open,
		matches,
		highlight: Math.min(highlight, Math.max(matches.length - 1, 0)),
		pick,
		/** Call from the textarea's onSelect / onChange to follow the caret. */
		track(element: HTMLTextAreaElement) {
			setCaret(element.selectionStart ?? element.value.length);
			setHighlight(0);
		},
		/** Handles arrow keys, Enter/Tab and Escape while open; returns true if it did. */
		onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
			if (!open) return false;
			if (event.key === "ArrowDown" || event.key === "ArrowUp") {
				event.preventDefault();
				const step = event.key === "ArrowDown" ? 1 : -1;
				setHighlight(
					(index) => (index + step + matches.length) % matches.length,
				);
				return true;
			}
			if (event.key === "Enter" || event.key === "Tab") {
				const person = matches[Math.min(highlight, matches.length - 1)];
				if (!person) return false;
				event.preventDefault();
				pick(person);
				return true;
			}
			if (event.key === "Escape" && active) {
				event.preventDefault();
				setDismissed(active.start);
				return true;
			}
			return false;
		},
	};
}

export function MentionSuggestions({
	id,
	matches,
	highlight,
	onPick,
}: {
	id: string;
	matches: Person[];
	highlight: number;
	onPick: (person: Person) => void;
}) {
	return (
		<div
			id={id}
			role="listbox"
			aria-label="People to mention"
			className="bg-popover text-popover-foreground ring-foreground/10 absolute bottom-full left-3 z-10 mb-2 flex w-72 flex-col gap-0.5 rounded-2xl p-1 shadow-md ring-1"
		>
			{matches.map((person, index) => {
				return (
					<button
						key={person.id}
						id={`${id}-${index}`}
						type="button"
						role="option"
						aria-selected={index === highlight}
						// Keep focus in the textarea while picking.
						onMouseDown={(event) => event.preventDefault()}
						onClick={() => onPick(person)}
						className={cn(
							"flex items-center gap-2 rounded-xl px-2 py-1.5 text-left text-sm",
							index === highlight
								? "bg-accent text-accent-foreground"
								: "hover:bg-muted",
						)}
					>
						{person.agent ? (
							<AgentAvatar
								size="sm"
								agent={person.agent}
								name={person.displayName}
								avatar={person.avatar}
								avatarCrop={person.avatarCrop}
							/>
						) : (
							<Avatar size="sm">
								{person.avatar && <AvatarImage src={person.avatar} alt="" />}
								<AvatarFallback>{initials(person.name)}</AvatarFallback>
							</Avatar>
						)}
						<span className="truncate font-medium">
							{person.agent
								? (person.displayName ?? agentLabel(person.agent))
								: person.name}
						</span>
						<span className="text-muted-foreground truncate">
							{person.agent
								? `${person.displayName ? `${agentLabel(person.agent)} ` : ""}via ${person.owner}`
								: `@${person.handle}`}
						</span>
					</button>
				);
			})}
		</div>
	);
}
