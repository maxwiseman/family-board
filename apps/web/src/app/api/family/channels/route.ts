import { z } from "zod";
import { api, boardServer, familyBoard } from "@/lib/family-board";
import { syncPrivateBoardGrant } from "@/lib/private-board-grants";
import {
	channelMembers,
	createPrivateChannel,
	humanActorId,
	openDirectMessage,
	setChannelMembers,
} from "@/lib/private-channels";

const syncGrant = syncPrivateBoardGrant.bind(null, boardServer);

export const GET = api(async (request, member) => {
	const path = new URL(request.url).searchParams.get("members");
	return path
		? channelMembers(member.id, path)
		: familyBoard(member).channels();
});

// This route uses an authenticated human session. MCP allows creation only.
export const POST = api(async (request, member) => {
	const input = z
		.union([
			z.strictObject({ directMemberId: humanActorId }),
			z.strictObject({ name: z.string(), memberIds: z.array(z.string()) }),
		])
		.parse(await request.json());
	return "directMemberId" in input
		? openDirectMessage(member.id, input.directMemberId, syncGrant)
		: createPrivateChannel(member.id, input.name, input.memberIds, syncGrant);
});

export const PATCH = api(async (request, member) => {
	const { path, memberIds } = z
		.strictObject({
			path: z.string(),
			memberIds: z.array(z.string()),
		})
		.parse(await request.json());
	return setChannelMembers(member.id, path, memberIds, syncGrant);
});
