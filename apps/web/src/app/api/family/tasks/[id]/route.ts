import { z } from "zod";

import { api, familyBoard } from "@/lib/family-board";

type Context = { params: Promise<{ id: string }> };

// One-shot task actions for people: complete, block, unblock, reopen, cancel, assign.
export async function POST(req: Request, ctx: Context) {
	const { id } = await ctx.params;
	return api(async (request, member) => {
		const body = z
			.object({
				action: z.enum([
					"complete",
					"block",
					"unblock",
					"reopen",
					"cancel",
					"assign",
				]),
				result: z.string().max(1000).optional(),
				reason: z.string().max(1000).optional(),
				for: z.string().nullable().optional(),
			})
			.parse(await request.json());
		return familyBoard(member).taskAction(id, body.action, body);
	})(req);
}
