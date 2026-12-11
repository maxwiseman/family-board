import "server-only";

import { z } from "zod";

// The storage engine accepts arbitrary short names, but recognizes only a fixed set of
// literal emoji. Encode the full Unicode sequence in a reversible ASCII name.
const prefix = "familyemoji_";
// Server runtime supports Unicode sets; the shared TypeScript target is older than ES2024.
const rgiEmoji = new RegExp("^\\p{RGI_Emoji}$", "v");

export function parseReaction(
	input: string,
): { kind: string; emoji: string } | null {
	if (input.length > 64) return null;
	const raw = input.trim().normalize("NFC");
	if (raw === "thumbs_up" || raw === "👍")
		return { kind: "thumbs_up", emoji: "👍" };
	if (raw === "heart" || raw === "❤" || raw === "❤️")
		return { kind: "heart", emoji: "❤️" };
	if (rgiEmoji.test(raw)) return { kind: raw, emoji: raw };
	const qualified = `${raw}\uFE0F`;
	if (rgiEmoji.test(qualified)) return { kind: qualified, emoji: qualified };
	return null;
}

export const reactionSchema = z
	.string()
	.max(64)
	.refine(
		(value) => parseReaction(value) !== null,
		"Choose or paste one emoji.",
	);

export function reactionKey(input: string): string {
	const parsed = parseReaction(reactionSchema.parse(input));
	if (!parsed) throw new Error("Unexpected invalid reaction.");
	if (parsed.kind === "thumbs_up" || parsed.kind === "heart")
		return parsed.kind;
	return prefix + Buffer.from(parsed.emoji, "utf8").toString("hex");
}

export function reactionFromKey(key: string) {
	if (key === "thumbs_up" || key === "heart") return parseReaction(key);
	if (!key.startsWith(prefix)) return null;
	const hex = key.slice(prefix.length);
	if (!/^(?:[0-9a-f]{2}){1,128}$/.test(hex)) return null;
	return parseReaction(Buffer.from(hex, "hex").toString("utf8"));
}
