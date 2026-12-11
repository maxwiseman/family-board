import { z } from "zod";

import { api, familyBoard } from "@/lib/family-board";

export const GET = api(async (request, member) => {
	const params = new URL(request.url).searchParams;
	return familyBoard(member).tasks({
		channel: params.get("channel") ?? undefined,
		state: params.get("state") ?? undefined,
	});
});

// Start a new task, or make an existing thread (`re`) a task.
export const POST = api(async (request, member) => {
	const body = z
		.union([
			z.object({ re: z.string() }),
			z.object({
				channel: z.string(),
				text: z.string().default(""),
				attachments: z.array(z.string()).optional(),
			}),
		])
		.parse(await request.json());
	const board = familyBoard(member);
	return "re" in body
		? board.makeTask(body.re)
		: board.createTask(body.channel, body.text, body.attachments);
});
