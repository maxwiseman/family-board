import { agentProfile } from "@family-board/db/schema/family";
import { and, eq } from "drizzle-orm";

import { auth, db } from "@/services";

const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

type Context = { params: Promise<{ userId: string; profile: string }> };

// A member's agent's picture, set over MCP or in settings.
export async function GET(request: Request, { params }: Context) {
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) return new Response("Sign in required", { status: 401 });
	const { userId, profile } = await params;
	const [row] = await db
		.select({ image: agentProfile.image })
		.from(agentProfile)
		.where(
			and(
				eq(agentProfile.userId, userId),
				eq(agentProfile.profile, profile.toLowerCase()),
			),
		)
		.limit(1);
	const match = row?.image ? DATA_URL.exec(row.image) : null;
	if (!match) return new Response("Not found", { status: 404 });
	return new Response(Buffer.from(match[2] ?? "", "base64"), {
		headers: {
			"content-type": match[1] ?? "image/png",
			"cache-control": "private, max-age=31536000, immutable",
			"content-security-policy": "sandbox",
			"x-content-type-options": "nosniff",
		},
	});
}
