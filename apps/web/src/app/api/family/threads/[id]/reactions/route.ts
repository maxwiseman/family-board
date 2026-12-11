import { z } from "zod";

import { api, BoardRequestError, familyBoard } from "@/lib/family-board";
import { parseReaction } from "@/lib/reaction-encoding";

type Context = { params: Promise<{ id: string }> };
export async function POST(req: Request, ctx: Context) {
	const { id } = await ctx.params;
	return api(async (request, member) => {
		const { emoji, remove } = z
			.object({ emoji: z.string(), remove: z.boolean().default(false) })
			.parse(await request.json());
		const parsed = parseReaction(emoji);
		if (!parsed) throw new BoardRequestError(400, "Choose or paste one emoji.");
		return familyBoard(member).react(id, parsed.kind, remove);
	})(req);
}
