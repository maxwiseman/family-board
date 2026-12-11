import { familyBoard } from "@/lib/family-board";
import { auth } from "@/services";

// Streams an attachment the signed-in member can read, with the board's safety headers.
export async function GET(
	request: Request,
	{ params }: { params: Promise<{ id: string }> },
) {
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) return new Response("Sign in required", { status: 401 });
	const { id } = await params;
	const response = await familyBoard(session.user).download(id);
	if (!response.ok)
		return new Response("Not found", {
			status: response.status === 501 ? 501 : 404,
		});
	const headers = new Headers();
	for (const name of [
		"content-type",
		"content-length",
		"content-disposition",
		"content-security-policy",
		"x-content-type-options",
	]) {
		const value = response.headers.get(name);
		if (value) headers.set(name, value);
	}
	headers.set(
		"content-security-policy",
		response.headers.get("content-security-policy") ?? "sandbox",
	);
	headers.set("x-content-type-options", "nosniff");
	headers.set("cache-control", "private, max-age=31536000, immutable");
	return new Response(response.body, { headers });
}
