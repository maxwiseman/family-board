import {
	createCipheriv,
	createDecipheriv,
	hkdfSync,
	randomBytes,
	timingSafeEqual,
} from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { checkServerIdentity } from "node:tls";
import ipaddr from "ipaddr.js";
import { Webhook } from "standardwebhooks";

/** Connector callback paths only. Never an arbitrary caller-controlled HTTP destination. */
export function callbackTarget(value: string): URL {
	const url = new URL(value);
	if (
		url.protocol !== "https:" ||
		url.hostname !== "connectors.api.openai.com" ||
		url.port ||
		url.username ||
		url.password ||
		url.search ||
		url.hash ||
		!/^\/webhook\/mcp-events\/[a-f0-9]{32}$/i.test(url.pathname) ||
		value !== url.href
	)
		throw new Error("Unsupported callback");
	return url;
}

export function equalString(a: string, b: string): boolean {
	const first = Buffer.from(a),
		second = Buffer.from(b);
	return first.length === second.length && timingSafeEqual(first, second);
}

export function isPublicIpv4(address: string): boolean {
	try {
		const ip = ipaddr.parse(address);
		return ip.kind() === "ipv4" && ip.range() === "unicast";
	} catch {
		return false;
	}
}

const keyFor = (master: string) =>
	Buffer.from(hkdfSync("sha256", master, "", "family-board/mcp-events/v1", 32));

/** Authenticated encryption binds the ciphertext to its subscription and field. */
export function encrypt(master: string, field: string, value: string): string {
	const nonce = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", keyFor(master), nonce);
	cipher.setAAD(Buffer.from(field));
	const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
	return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString("base64");
}
export function decrypt(master: string, field: string, value: string): string {
	const bytes = Buffer.from(value, "base64");
	const cipher = createDecipheriv(
		"aes-256-gcm",
		keyFor(master),
		bytes.subarray(0, 12),
	);
	cipher.setAAD(Buffer.from(field));
	cipher.setAuthTag(bytes.subarray(12, 28));
	return Buffer.concat([
		cipher.update(bytes.subarray(28)),
		cipher.final(),
	]).toString("utf8");
}

export function signedBody(
	subscriptionId: string,
	id: string,
	data: object,
	secret: string,
	previous?: string,
) {
	const body = JSON.stringify(data);
	if (Buffer.byteLength(body) > 4096) throw new Error("Event exceeds limit");
	const date = new Date();
	const signatures = [new Webhook(secret).sign(id, date, body)];
	if (previous && previous !== secret)
		signatures.push(new Webhook(previous).sign(id, date, body));
	return {
		body,
		headers: {
			"Content-Type": "application/json",
			"Content-Length": String(Buffer.byteLength(body)),
			"webhook-id": id,
			"webhook-timestamp": String(Math.floor(date.getTime() / 1000)),
			"webhook-signature": signatures.join(" "),
			"X-MCP-Subscription-Id": subscriptionId,
		},
	};
}

/** Resolve once, validate, connect only to that address; Node verifies TLS for the original host.
 * There is no redirect handler, proxy, configurable host, or unrestricted response body. */
export async function sendWebhook(
	urlString: string,
	packet: ReturnType<typeof signedBody>,
	callerSignal?: AbortSignal,
) {
	const url = callbackTarget(urlString);
	const signal = callerSignal
		? AbortSignal.any([callerSignal, AbortSignal.timeout(8_000)])
		: AbortSignal.timeout(8_000);
	const addresses = await Promise.race([
		lookup(url.hostname, { family: 4, all: true }),
		new Promise<never>((_, reject) => {
			if (signal.aborted) reject(new Error("Callback timeout"));
			else
				signal.addEventListener(
					"abort",
					() => reject(new Error("Callback timeout")),
					{ once: true },
				);
		}),
	]);
	if (!addresses.length || addresses.some((a) => !isPublicIpv4(a.address)))
		throw new Error("Callback unavailable");
	const address = addresses[0]!.address;
	return new Promise<{ status: number; body: string }>((resolve, reject) => {
		const req = request(
			{
				method: "POST",
				hostname: address,
				port: 443,
				path: url.pathname,
				servername: url.hostname,
				headers: { ...packet.headers, Host: url.hostname },
				rejectUnauthorized: true,
				checkServerIdentity: (_, cert) =>
					checkServerIdentity(url.hostname, cert),
				agent: false,
				signal,
			},
			(response) => {
				const chunks: Buffer[] = [];
				let bytes = 0;
				response.on("data", (chunk: Buffer) => {
					bytes += chunk.length;
					if (bytes > 4096) {
						response.destroy(new Error("Callback response too large"));
						return;
					}
					chunks.push(chunk);
				});
				response.on("error", reject);
				response.on("end", () =>
					resolve({
						status: response.statusCode ?? 0,
						body: Buffer.concat(chunks).toString("utf8"),
					}),
				);
			},
		);
		req.on("error", reject);
		req.end(packet.body);
	});
}
