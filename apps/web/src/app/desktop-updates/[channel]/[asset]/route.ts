import { BlobNotFoundError, get } from "@vercel/blob";
import { desktopReleaseAsset } from "@/lib/desktop-release";

export const runtime = "nodejs";

export async function GET(
	_request: Request,
	{ params }: { params: Promise<{ channel: string; asset: string }> },
) {
	// Off unless the project owner approves unlisted distribution of app
	// binaries. This never changes sign-in requirements for Family Board data.
	if (process.env.FAMILY_BOARD_DESKTOP_DISTRIBUTION !== "unlisted")
		return new Response("Not found", { status: 404 });
	const { channel, asset } = await params;
	const file = desktopReleaseAsset(channel, asset);
	if (!file) return new Response("Not found", { status: 404 });

	try {
		const result = await get(file.pathname, { access: "private" });
		if (result?.statusCode !== 200)
			return new Response("Not found", { status: 404 });
		return new Response(result.stream, {
			headers: {
				"Cache-Control": file.cacheControl,
				"Content-Disposition": file.disposition,
				"Content-Type": file.contentType,
				"Content-Length": String(result.blob.size),
				"X-Content-Type-Options": "nosniff",
				"X-Robots-Tag": "noindex, nofollow",
			},
		});
	} catch (error) {
		if (error instanceof BlobNotFoundError)
			return new Response("Not found", { status: 404 });
		return new Response("Desktop downloads unavailable", { status: 503 });
	}
}
