export const REACTION_OPTIONS = [
	{ kind: "thumbs_up", emoji: "👍", label: "Thumbs up" },
	{ kind: "heart", emoji: "❤️", label: "Heart" },
	{ kind: "‼️", emoji: "‼️", label: "Double exclamation" },
	{ kind: "🎉", emoji: "🎉", label: "Celebrate" },
	{ kind: "😂", emoji: "😂", label: "Laugh" },
	{ kind: "👀", emoji: "👀", label: "Eyes" },
] as const;

export type Reaction = {
	kind: string;
	/** Older clients only use kind for their two known reactions. */
	emoji?: string;
	mine: boolean;
	names: string[];
};

export function emojiFor(kind: string) {
	return REACTION_OPTIONS.find((option) => option.kind === kind)?.emoji ?? kind;
}
