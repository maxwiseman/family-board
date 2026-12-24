import { handleCallback } from "@vercel/queue";
import { z } from "zod";
import { notifyMembers } from "@/lib/push-publish";
export const POST = handleCallback(async (message) => {
	const { ids } = z
		.strictObject({ ids: z.array(z.string()).max(100) })
		.parse(message);
	await notifyMembers(ids);
});
