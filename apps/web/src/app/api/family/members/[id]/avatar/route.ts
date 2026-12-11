import { user } from "@family-board/db/schema/auth";
import { eq } from "drizzle-orm";

import { auth, db } from "@/services";

// Profile pictures are stored as small data URLs on the user; serve them as images.
const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

export async function GET(
	request: Request,
	{ params }: { params: Promise<{ id: string }> },
) {
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) return new Response("Sign in required", { status: 401 });
	const { id } = await params;
	const [row] = await db
		.select({ image: user.image })
		.from(user)
		.where(eq(user.id, id))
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
