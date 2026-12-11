const channels = new Set(["mac-arm64", "mac-x64", "win-x64"]);

// Only desktop release artifacts can be served. Never accept arbitrary Blob
// paths from a caller, even if we use the same private store as attachments.
export function desktopReleaseAsset(channel: string, asset: string) {
	if (
		!channels.has(channel) ||
		asset.length > 128 ||
		/[^a-zA-Z0-9.-]/.test(asset)
	)
		return null;
	const isFeed = asset === "signed-release.json";
	const isInstaller = new RegExp(
		`^Family-Board-[0-9]+\\.[0-9]+\\.[0-9]+-${channel}\\.${channel.startsWith("mac-") ? "pkg" : "exe"}$`,
	).test(asset);
	const isUpdate = new RegExp(
		`^ai\\.maxw\\.family-board-[0-9]+\\.[0-9]+\\.[0-9]+-${channel}-full\\.nupkg$`,
	).test(asset);
	if (!isFeed && !isInstaller && !isUpdate) return null;
	return {
		pathname: `desktop-releases/v1/${channel}/${asset}`,
		contentType: isFeed ? "application/json" : "application/octet-stream",
		disposition: isFeed ? "inline" : `attachment; filename="${asset}"`,
		cacheControl: isFeed ? "no-cache" : "public, max-age=86400, immutable",
		isFeed,
	};
}
