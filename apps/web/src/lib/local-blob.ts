import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { BlobStore } from "@vercel/board/backend-postgres";

/**
 * A blob store on the local disk, for development without a Vercel Blob token.
 * Files land in apps/web/.data/board-blobs (gitignored). Never used on Vercel.
 */
export function localBlob(
	dir = path.join(
		/*turbopackIgnore: true*/ process.cwd(),
		".data",
		"board-blobs",
	),
): BlobStore {
	const file = (key: string) =>
		path.join(/*turbopackIgnore: true*/ dir, encodeURIComponent(key));
	return {
		async put(key, data, contentType) {
			await mkdir(/*turbopackIgnore: true*/ dir, { recursive: true });
			await writeFile(/*turbopackIgnore: true*/ file(key), data);
			await writeFile(
				/*turbopackIgnore: true*/ `${file(key)}.type`,
				contentType,
			);
		},
		async get(key) {
			try {
				const [data, contentType] = await Promise.all([
					readFile(/*turbopackIgnore: true*/ file(key)),
					readFile(/*turbopackIgnore: true*/ `${file(key)}.type`, "utf8"),
				]);
				return { data: new Uint8Array(data), contentType };
			} catch {
				return null;
			}
		},
	};
}
