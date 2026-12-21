"use client";

import {
	Avatar,
	AvatarFallback,
	AvatarImage,
} from "@family-board/ui/components/avatar";
import { Button } from "@family-board/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@family-board/ui/components/dialog";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
} from "@family-board/ui/components/input-group";
import { Spinner } from "@family-board/ui/components/spinner";
import { Search } from "lucide-react";
import { useState } from "react";
import {
	type Channel,
	initials,
	type Person,
	request,
	useBoardQuery,
} from "./board-api";

export function MemberAvatar({
	person,
	size = "sm",
	className,
}: {
	person: { name?: string; avatar?: string };
	size?: "sm" | "default" | "lg";
	className?: string;
}) {
	return (
		<Avatar size={size} className={className}>
			{person.avatar && <AvatarImage src={person.avatar} alt="" />}
			<AvatarFallback aria-hidden="true">
				{initials(person.name ?? "")}
			</AvatarFallback>
		</Avatar>
	);
}

export function DirectMessageDialog({
	ownerId,
	onOpen,
	onClose,
}: {
	ownerId: string;
	onOpen: (channel: Channel) => void;
	onClose: () => void;
}) {
	const [search, setSearch] = useState("");
	const [opening, setOpening] = useState<string>();
	const [error, setError] = useState<string>();
	const people = useBoardQuery<{ people: Person[] }>("/api/family/people", 0);
	const needle = search.trim().toLocaleLowerCase();
	const matches = people.data?.people
		.filter(
			(person) =>
				!person.agent &&
				person.id !== `family:member:${ownerId}` &&
				`${person.name} @${person.handle}`.toLocaleLowerCase().includes(needle),
		)
		.sort((a, b) => a.name.localeCompare(b.name));

	async function open(directMemberId: string) {
		if (opening) return;
		setOpening(directMemberId);
		setError(undefined);
		try {
			onOpen(
				await request<Channel>("/api/family/channels", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ directMemberId }),
				}),
			);
		} catch (e) {
			setError(
				e instanceof Error ? e.message : "Couldn’t open this conversation.",
			);
			setOpening(undefined);
		}
	}

	return (
		<Dialog
			open
			onOpenChange={(value) => {
				if (!value && !opening) onClose();
			}}
		>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>New direct message</DialogTitle>
					<DialogDescription>
						Choose a family member. Assistants connected to either account can
						read and reply.
					</DialogDescription>
				</DialogHeader>
				<InputGroup>
					<InputGroupAddon>
						<Search />
					</InputGroupAddon>
					<InputGroupInput
						aria-label="Find a family member"
						placeholder="Find a family member"
						value={search}
						onChange={(event) => setSearch(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && matches?.length === 1 && matches[0])
								void open(matches[0].id);
						}}
					/>
				</InputGroup>
				{(error || people.error) && (
					<p role="alert" className="text-destructive text-sm">
						{error || people.error}
					</p>
				)}
				<div className="-mx-2 max-h-[min(46dvh,22rem)] space-y-1 overflow-y-auto px-1 py-1">
					{people.loading && (
						<p className="text-muted-foreground px-2 text-sm">
							Loading family members…
						</p>
					)}
					{matches?.length === 0 && (
						<p className="text-muted-foreground px-2 text-sm">
							{needle
								? "No matching family members."
								: "No other family members yet."}
						</p>
					)}
					{matches?.map((person) => (
						<Button
							key={person.id}
							variant="ghost"
							className="h-12 w-full justify-start gap-3 px-2"
							disabled={!!opening}
							onClick={() => void open(person.id)}
						>
							<MemberAvatar person={person} size="default" />
							<span className="truncate">{person.name}</span>
							{opening === person.id && <Spinner className="ml-auto" />}
						</Button>
					))}
				</div>
			</DialogContent>
		</Dialog>
	);
}
