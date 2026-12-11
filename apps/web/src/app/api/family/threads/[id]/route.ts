import { z } from "zod";

import { api, familyBoard, messageEditInput } from "@/lib/family-board";

type Context = { params: Promise<{ id: string }> };
export async function GET(req: Request, ctx: Context) {
	const { id } = await ctx.params;
	return api(async (_, member) => familyBoard(member).thread(id))(req);
}
export async function POST(req: Request, ctx: Context) {
	const { id } = await ctx.params;
	return api(async (request, member) => {
		const { text, attachments } = z
			.object({
				text: z.string().default(""),
				attachments: z.array(z.string()).optional(),
			})
			.parse(await request.json());
		return familyBoard(member).reply(id, text, attachments);
	})(req);
}
export async function PATCH(req: Request, ctx: Context) {
	const { id } = await ctx.params;
	return api(async (request, member) =>
		familyBoard(member).edit(id, messageEditInput.parse(await request.json())),
	)(req);
}
