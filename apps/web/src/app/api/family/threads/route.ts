import { z } from "zod";

import { api, familyBoard } from "@/lib/family-board";
export const GET = api(async (req, member) => {
	const params = new URL(req.url).searchParams;
	return familyBoard(member).threads(
		params.get("channel") || "general",
		params.get("replies") === "inline",
	);
});
export const POST = api(async (req, member) => {
	const { channel, text, attachments } = z
		.object({
			channel: z.string(),
			text: z.string().default(""),
			attachments: z.array(z.string()).optional(),
		})
		.parse(await req.json());
	return familyBoard(member).post(channel, text, attachments);
});
