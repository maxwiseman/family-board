import { handleCallback } from "@vercel/queue";
import { deliverBoardEvent } from "@/lib/mcp-events";

export const maxDuration = 30;
// Queue-triggered private Vercel function; bounded retries with stable event IDs.
export const POST = handleCallback(
	async (message) => {
		await deliverBoardEvent(message);
	},
	{
		visibilityTimeoutSeconds: 60,
		retry: (_, metadata) =>
			metadata.deliveryCount >= 6
				? { acknowledge: true }
				: { afterSeconds: Math.min(300, 10 * 2 ** metadata.deliveryCount) },
	},
);
