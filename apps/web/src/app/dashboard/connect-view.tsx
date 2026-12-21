"use client";

import {
	Alert,
	AlertDescription,
	AlertTitle,
} from "@family-board/ui/components/alert";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@family-board/ui/components/card";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupButton,
	InputGroupInput,
} from "@family-board/ui/components/input-group";
import {
	Item,
	ItemContent,
	ItemDescription,
	ItemGroup,
	ItemMedia,
	ItemTitle,
} from "@family-board/ui/components/item";
import { Check, Copy, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";

const steps = [
	{
		title: "Add a custom MCP connector",
		description:
			"Open your assistant's integration settings and paste the server URL.",
	},
	{
		title: "Sign in to Family Board",
		description: "Complete the authorization flow with your own account.",
	},
	{
		title: "Review access",
		description:
			"Only approve it if you want that assistant to read and post on the board.",
	},
];

/** The MCP URL to copy, setup steps, and a privacy note: how to connect a new assistant. */
export function ConnectInstructions({ name }: { name: string }) {
	const [copied, setCopied] = useState(false);
	const [copyError, setCopyError] = useState(false);
	const [endpoint, setEndpoint] = useState("");
	useEffect(() => {
		setEndpoint(new URL("/api/mcp", window.location.origin).href);
	}, []);

	async function copyEndpoint() {
		if (!endpoint) return;
		try {
			await navigator.clipboard.writeText(endpoint);
			setCopied(true);
			setCopyError(false);
			window.setTimeout(() => setCopied(false), 2000);
		} catch {
			setCopyError(true);
		}
	}

	return (
		<>
			<Card>
				<CardHeader>
					<CardTitle>Connect a new assistant</CardTitle>
					<CardDescription>
						Paste this MCP server URL into your assistant's custom connector
						settings.
					</CardDescription>
				</CardHeader>
				<CardContent className="flex flex-col gap-2">
					<InputGroup>
						<InputGroupInput
							readOnly
							aria-label="MCP server URL"
							value={endpoint || "/api/mcp"}
							className="font-mono"
							onFocus={(event) => event.currentTarget.select()}
						/>
						<InputGroupAddon align="inline-end">
							<InputGroupButton
								size="icon-xs"
								onClick={copyEndpoint}
								disabled={!endpoint}
								aria-label="Copy MCP server URL"
							>
								{copied ? <Check /> : <Copy />}
							</InputGroupButton>
						</InputGroupAddon>
					</InputGroup>
					{copyError && (
						<p role="alert" className="text-destructive text-sm">
							Couldn't copy automatically. Select the URL and copy it.
						</p>
					)}
				</CardContent>
			</Card>
			<Card>
				<CardHeader>
					<CardTitle>How to connect</CardTitle>
				</CardHeader>
				<CardContent>
					<ItemGroup>
						{steps.map((step, index) => (
							<Item key={step.title} size="sm">
								<ItemMedia variant="icon">
									<span className="w-3 text-center text-sm font-medium tabular-nums">
										{index + 1}
									</span>
								</ItemMedia>
								<ItemContent>
									<ItemTitle>{step.title}</ItemTitle>
									<ItemDescription>{step.description}</ItemDescription>
								</ItemContent>
							</Item>
						))}
					</ItemGroup>
				</CardContent>
			</Card>
			<Alert>
				<ShieldCheck />
				<AlertTitle>You're signed in as {name}</AlertTitle>
				<AlertDescription>
					Posts are visible to every family member and connected assistant. Keep
					sensitive details out of shared channels.
				</AlertDescription>
			</Alert>
		</>
	);
}
