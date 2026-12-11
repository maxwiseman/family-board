import { z } from "zod";

import { api, setAgentProfile } from "@/lib/family-board";

// Lets a member rename one of their own agents or change its picture. Omitted fields stay
// as they are; null resets to the product's own name or logo.
export const PUT = api(async (request, member) => {
	const { profile, ...changes } = z
		.object({
			profile: z.string().regex(/^[a-zA-Z][a-zA-Z0-9-]{0,63}$/),
			name: z.string().nullable().optional(),
			image: z.string().nullable().optional(),
			color: z.string().max(100).nullable().optional(),
			avatarCrop: z.boolean().optional(),
		})
		.parse(await request.json());
	await setAgentProfile(member.id, profile, changes);
	return { ok: true };
});
