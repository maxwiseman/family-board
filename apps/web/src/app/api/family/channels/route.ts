import { z } from "zod";
import { api, boardServer, familyBoard } from "@/lib/family-board";
import { syncPrivateBoardGrant } from "@/lib/private-board-grants";
import {
	channelMembers,
	createPrivateChannel,
	setChannelMembers,
} from "@/lib/private-channels";

const syncGrant = (
	path: string,
	owner: string,
	members: string[],
	previous: string[],
) => syncPrivateBoardGrant(boardServer, path, owner, members, previous);

export const GET = api(async (request, member) => {
	const path = new URL(request.url).searchParams.get("members");
	return path
		? channelMembers(member.id, path)
		: familyBoard(member).channels();
});

// This is the authenticated human-session API only; no MCP membership tools exist.
export const POST = api(async (request, member) => {
	const { name, memberIds } = z
		.strictObject({
			name: z.string(),
			memberIds: z.array(z.string()),
		})
		.parse(await request.json());
	return createPrivateChannel(member.id, name, memberIds, syncGrant);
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
