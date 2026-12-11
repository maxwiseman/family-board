import { z } from "zod";

import { api, familyBoard } from "@/lib/family-board";
import { REACTION_KINDS } from "@/lib/reactions";

type Context = { params: Promise<{ id: string }> };
export async function POST(req: Request, ctx: Context) {
	const { id } = await ctx.params;
	return api(async (request, member) => {
		const { emoji, remove } = z
			.object({
				emoji: z.enum(REACTION_KINDS),
				remove: z.boolean().default(false),
			})
			.parse(await request.json());
		return familyBoard(member).react(id, emoji, remove);
	})(req);
}
