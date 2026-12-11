import { ENV } from "@/env.server";
import { boardServer, KNOWN_AGENTS } from "@/lib/family-board";

// The board ships SVG marks for well-known agents; serve them same-origin for the UI.
export async function GET(
	_: Request,
	{ params }: { params: Promise<{ name: string }> },
) {
	const { name } = await params;
	if (!(KNOWN_AGENTS as readonly string[]).includes(name)) {
		return new Response("Not found", { status: 404 });
	}
	const response = await boardServer.fetch(
		new Request(new URL(`/api/board/avatars/${name}`, ENV.BETTER_AUTH_URL)),
	);
	if (!response.ok) return new Response("Not found", { status: 404 });
	return new Response(response.body, {
		headers: {
			"content-type": response.headers.get("content-type") ?? "image/svg+xml",
			"cache-control": "public, max-age=86400",
			"x-content-type-options": "nosniff",
			"content-security-policy":
				"default-src 'none'; style-src 'unsafe-inline'",
		},
	});
}
