export const REACTION_KINDS = ["thumbs_up", "heart"] as const;
export type ReactionKind = (typeof REACTION_KINDS)[number];

export const REACTION_OPTIONS = [
	{ kind: "thumbs_up", emoji: "👍", label: "Thumbs up" },
	{ kind: "heart", emoji: "❤️", label: "Heart" },
] as const satisfies readonly {
	kind: ReactionKind;
	emoji: string;
	label: string;
}[];

export type Reaction = {
	kind: ReactionKind;
	mine: boolean;
	names: string[];
};
