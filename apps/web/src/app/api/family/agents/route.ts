import { listAgents } from "@/lib/agents";
import { api } from "@/lib/family-board";

export const GET = api(async (_, member) => ({
	agents: await listAgents(member.id),
}));
