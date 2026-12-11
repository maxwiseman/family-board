import "server-only";
import {
	oauthAccessToken,
	oauthClient,
	oauthConsent,
	oauthRefreshToken,
} from "@family-board/db/schema/auth";
import {
	agentProfile,
	eventSubscription,
} from "@family-board/db/schema/family";
import { and, desc, eq, max, sql } from "drizzle-orm";

import { db } from "@/services";

import { parseStoredColor } from "./agent-color";
import { agentProfileFor } from "./family-board";

/** The assistants a member has connected over MCP: one per OAuth client they approved. */
export async function listAgents(userId: string) {
	const rows = await db
		.select({
			clientId: oauthConsent.clientId,
			name: oauthClient.name,
			uri: oauthClient.uri,
			scopes: oauthConsent.scopes,
			connectedAt: oauthConsent.createdAt,
		})
		.from(oauthConsent)
		.innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
		.where(eq(oauthConsent.userId, userId))
		.orderBy(desc(oauthConsent.createdAt));
	const used = await db
		.select({
			clientId: oauthAccessToken.clientId,
			lastUsedAt: max(oauthAccessToken.createdAt),
		})
		.from(oauthAccessToken)
		.where(eq(oauthAccessToken.userId, userId))
		.groupBy(oauthAccessToken.clientId);
	const lastUsed = new Map(used.map((row) => [row.clientId, row.lastUsedAt]));
	const pictures = await db
		.select({
			profile: agentProfile.profile,
			name: agentProfile.name,
			color: agentProfile.color,
			avatarCrop: agentProfile.avatarCrop,
			hasImage: sql<boolean>`${agentProfile.image} is not null`,
			updatedAt: agentProfile.updatedAt,
		})
		.from(agentProfile)
		.where(eq(agentProfile.userId, userId));
	const custom = new Map(
		pictures.map((row) => [
			row.profile,
			{
				displayName: row.name,
				color: parseStoredColor(row.color) ?? null,
				avatarCrop: row.avatarCrop,
				avatar: row.hasImage
					? `/api/family/agent-avatars/${userId}/${encodeURIComponent(row.profile)}?v=${row.updatedAt.getTime()}`
					: null,
			},
		]),
	);
	return rows.map((row) => {
		const profile = agentProfileFor({ name: row.name, clientId: row.clientId });
		return {
			clientId: row.clientId,
			name: row.name || "Unnamed app",
			profile,
			displayName: custom.get(profile)?.displayName ?? null,
			color: custom.get(profile)?.color ?? null,
			avatar: custom.get(profile)?.avatar ?? null,
			avatarCrop: custom.get(profile)?.avatarCrop ?? true,
			uri: row.uri,
			scopes: row.scopes,
			connectedAt: row.connectedAt?.toISOString() ?? null,
			lastUsedAt: lastUsed.get(row.clientId)?.toISOString() ?? null,
		};
	});
}

/**
 * Disconnects an assistant: removes the member's consent and every token issued to it.
 * Better Auth's own delete-consent leaves refresh tokens alive, so this does both.
 * Access tokens are short-lived JWTs; the MCP route also refuses any client without consent.
 */
export async function revokeAgent(userId: string, clientId: string) {
	{
		const forClient = <T extends { userId: unknown; clientId: unknown }>(
			table: T,
		) =>
			and(
				eq(table.userId as typeof oauthConsent.userId, userId),
				eq(table.clientId as typeof oauthConsent.clientId, clientId),
			);
		// The Neon HTTP driver supports atomic batches, not interactive transactions.
		await db.batch([
			db
				.delete(eventSubscription)
				.where(
					and(
						eq(eventSubscription.userId, userId),
						eq(eventSubscription.clientId, clientId),
					),
				),
			db.delete(oauthAccessToken).where(forClient(oauthAccessToken)),
			db.delete(oauthRefreshToken).where(forClient(oauthRefreshToken)),
			db.delete(oauthConsent).where(forClient(oauthConsent)),
		]);
	}
}

/** Whether a member still allows a client: revoked connections stop working at once. */
export async function hasConsent(userId: string, clientId: string) {
	const [row] = await db
		.select({ id: oauthConsent.id })
		.from(oauthConsent)
		.where(
			and(eq(oauthConsent.userId, userId), eq(oauthConsent.clientId, clientId)),
		)
		.limit(1);
	return !!row;
}
