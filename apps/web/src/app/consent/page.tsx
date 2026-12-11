import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { buttonVariants } from "@family-board/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@family-board/ui/components/card";
import {
	Item,
	ItemContent,
	ItemDescription,
	ItemTitle,
} from "@family-board/ui/components/item";
import { Check } from "lucide-react";
import { headers } from "next/headers";
import Link from "next/link";

import AuthShell from "@/components/auth-shell";
import { auth } from "@/services";

import ConsentActions from "./consent-actions";

const scopeLabels: Record<string, string> = {
	"family:board":
		"Read family conversations, publish posts, and reply to threads",
	openid: "Identify your account",
	profile: "Read your basic account profile",
	email: "Read your account email address",
	offline_access: "Stay connected when you are away",
};

function destinationLabel(uri: string) {
	try {
		const url = new URL(uri);
		return url.host || uri;
	} catch {
		return uri;
	}
}

function InvalidRequest() {
	return (
		<AuthShell>
			<Card>
				<CardHeader className="text-center">
					<CardTitle className="text-xl">Request unavailable</CardTitle>
					<CardDescription>
						The authorization request has expired, is invalid, or you're no
						longer signed in. Restart the connector setup in the app that asked
						for access.
					</CardDescription>
				</CardHeader>
				<CardFooter>
					<Link
						href="/dashboard"
						className={buttonVariants({ className: "w-full" })}
					>
						Back to the board
					</Link>
				</CardFooter>
			</Card>
		</AuthShell>
	);
}

export default async function ConsentPage({
	searchParams,
}: {
	searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
	const params = new URLSearchParams();
	for (const [key, values] of Object.entries(await searchParams)) {
		for (const value of typeof values === "string"
			? [values]
			: (values ?? [])) {
			params.append(key, value);
		}
	}

	// Only the provider-signed parameters are authoritative. Verify them using
	// the current OAuth provider secret on the server, never in client code.
	const signed = new Set(["sig", "ba_param", ...params.getAll("ba_param")]);
	const query = new URLSearchParams(
		Array.from(params).filter(([key]) => signed.has(key)),
	);
	const clientId = query.get("client_id");
	const redirectUri = query.get("redirect_uri");
	if (!clientId || !redirectUri) return <InvalidRequest />;
	const { secret } = await auth.$context;
	if (!(await verifyOAuthQueryParams(query.toString(), secret))) {
		return <InvalidRequest />;
	}
	const requestHeaders = await headers();
	const session = await auth.api.getSession({ headers: requestHeaders });
	if (!session?.user) return <InvalidRequest />;

	const client = await auth.api
		.getOAuthClientPublic({
			query: { client_id: clientId },
			headers: requestHeaders,
		})
		.catch(() => null);
	if (!client) return <InvalidRequest />;
	const scopes = (query.get("scope") ?? "").split(/\s+/).filter(Boolean);
	const clientLabel =
		typeof client.client_name === "string" && client.client_name.trim()
			? client.client_name
			: "An external app";
	const clientHost = clientId.startsWith("https://")
		? destinationLabel(clientId)
		: null;

	return (
		<AuthShell>
			<Card>
				<CardHeader className="text-center">
					<CardTitle className="text-xl">Connect to Family Board</CardTitle>
					<CardDescription>
						Review this app's request before giving it access to your family's
						board.
					</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-4">
					<Item variant="muted">
						<ItemContent>
							<ItemTitle className="break-all">{clientLabel}</ItemTitle>
							<ItemDescription className="line-clamp-none">
								App-provided name, not independently verified.
								{clientHost && <> Origin: {clientHost}.</>} Returns to{" "}
								{destinationLabel(redirectUri)}.
							</ItemDescription>
						</ItemContent>
					</Item>
					<div className="flex flex-col gap-2">
						<p className="text-sm font-medium">Requested access</p>
						<ul className="text-muted-foreground flex flex-col gap-2 text-sm">
							{scopes.map((scope) => (
								<li key={scope} className="flex items-start gap-2">
									<Check className="text-primary mt-0.5 size-4 shrink-0" />
									<span>
										{Object.hasOwn(scopeLabels, scope)
											? scopeLabels[scope]
											: scope}
									</span>
								</li>
							))}
							{scopes.length === 0 && <li>No explicit scopes listed.</li>}
						</ul>
					</div>
					<p className="text-muted-foreground text-sm">
						Signed in as {session.user.name}. Only approve if you recognize this
						app. Its activity is visible to other family members.
					</p>
				</CardContent>
				<CardFooter>
					<ConsentActions />
				</CardFooter>
			</Card>
		</AuthShell>
	);
}
