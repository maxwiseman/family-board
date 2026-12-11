import { revokeAgent } from "@/lib/agents";
import { api } from "@/lib/family-board";

type Context = { params: Promise<{ clientId: string }> };

export async function DELETE(req: Request, ctx: Context) {
	const { clientId } = await ctx.params;
	return api(async (_, member) => {
		await revokeAgent(member.id, clientId);
		return { ok: true };
	})(req);
}
