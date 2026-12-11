"use client";

import { Button } from "@family-board/ui/components/button";
import { Spinner } from "@family-board/ui/components/spinner";
import { useState } from "react";

import { authClient } from "@/lib/auth-client";

export default function ConsentActions() {
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string>();
	async function respond(accept: boolean) {
		if (pending) return;
		setPending(true);
		setError(undefined);
		try {
			// oauthProviderClient automatically attaches the signed OAuth query and
			// the Better Auth redirect plugin follows its verified continuation URL.
			const result = await authClient.oauth2.consent({ accept });
			if (result.error) {
				setError(result.error.message || "Unable to complete authorization.");
				setPending(false);
			}
		} catch {
			setError("Unable to connect. Please restart setup or try again.");
			setPending(false);
		}
	}
	return (
		<div className="flex w-full flex-col gap-3">
			{error && (
				<p className="text-destructive text-sm" role="alert">
					{error}
				</p>
			)}
			<div className="grid grid-cols-2 gap-2">
				<Button
					variant="outline"
					disabled={pending}
					type="button"
					onClick={() => respond(false)}
				>
					Deny
				</Button>
				<Button disabled={pending} type="button" onClick={() => respond(true)}>
					{pending && <Spinner data-icon="inline-start" />}
					Allow
				</Button>
			</div>
		</div>
	);
}
