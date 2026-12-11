import {
	api,
	BoardRequestError,
	familyBoard,
	MAX_UPLOAD_BYTES,
} from "@/lib/family-board";

// Upload one file: the body is the file, its name in x-filename (URI-encoded).
export const POST = api(async (request, member) => {
	const declared = Number(request.headers.get("content-length") ?? 0);
	if (declared > MAX_UPLOAD_BYTES)
		throw new BoardRequestError(413, "Files can be up to 4 MB.");
	const data = await request.arrayBuffer();
	let name = "file";
	try {
		name = decodeURIComponent(request.headers.get("x-filename") ?? "file");
	} catch {}
	return familyBoard(member).upload({
		data,
		name,
		channel: request.headers.get("x-family-channel") ?? undefined,
		type: request.headers.get("content-type") ?? "application/octet-stream",
	});
});
