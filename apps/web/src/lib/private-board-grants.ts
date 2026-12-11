import "server-only";
import type { board } from "@vercel/board";

type Board = ReturnType<typeof board>;
const closeReserved = { private: "none", "private/": "none" } as const;
type Principal = { kind: "user"; userId: string };

const principal = (id: string): Principal => ({
	kind: "user",
	userId: id,
});

/**
 * The durable Board grant also fences app releases which used generic wildcard request
 * scopes. Keep a single exact grant per channel; app request scopes still narrow it.
 * Called inside the app's serialized membership mutation. Never grant descendants.
 */
export async function syncPrivateBoardGrant(
	board: Board,
	path: string,
	ownerId: string,
	memberIds: string[],
	oldMembers: string[],
) {
	const grants = await board.grants();
	if (
		!grants.some(
			(g) =>
				Object.hasOwn(g.can, "private/") &&
				g.principals.length === 1 &&
				g.principals[0]?.kind === "everyone" &&
				Array.isArray(g.can["private/"]) &&
				g.can["private/"].length === 0 &&
				Array.isArray(g.can.private) &&
				g.can.private.length === 0,
		)
	) {
		await board.createGrant(
			{ principals: [{ kind: "everyone" }], can: closeReserved },
			{ lockMeOut: true },
		);
	}
	const exact = grants.filter((g) => Object.hasOwn(g.can, path));
	if (
		exact.length > 1 ||
		(exact[0] &&
			(Object.keys(exact[0].can).length !== 1 ||
				exact[0].principals.some((p) => p.kind !== "user" || !p.userId)))
	)
		throw new Error(
			"Unexpected overlapping Board grants; private channel is unavailable",
		);
	const allow = { [path]: "all" } as const;
	const permitted = [ownerId, ...memberIds.filter((id) => id !== ownerId)];
	if (!exact[0]) {
		await board.createGrant(
			{
				principals: permitted.map(principal),
				can: allow,
			},
			{ lockMeOut: true },
		);
		return;
	}
	// Read actual persisted principals rather than trusting an application snapshot after a retry.
	const actual = exact[0].principals.flatMap((p) =>
		p.kind === "user" && p.userId ? [p.userId] : [],
	);
	const remove = [...new Set([...actual, ...oldMembers])].filter(
		(id) => actual.includes(id) && !permitted.includes(id),
	);
	const add = permitted.filter((id) => !actual.includes(id));
	if (remove.length || add.length) {
		await board.updateGrant(
			exact[0].id,
			{
				...(add.length ? { add: add.map(principal) } : {}),
				...(remove.length ? { remove: remove.map(principal) } : {}),
			},
			{ lockMeOut: true },
		);
	}
}
