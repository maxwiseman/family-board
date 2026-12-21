"use client";

import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@family-board/ui/components/alert-dialog";
import {
	Avatar,
	AvatarFallback,
	AvatarImage,
} from "@family-board/ui/components/avatar";
import { Button } from "@family-board/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@family-board/ui/components/card";
import { Checkbox } from "@family-board/ui/components/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@family-board/ui/components/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@family-board/ui/components/dropdown-menu";
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from "@family-board/ui/components/empty";
import {
	Field,
	FieldDescription,
	FieldError,
	FieldGroup,
	FieldLabel,
} from "@family-board/ui/components/field";
import { Input } from "@family-board/ui/components/input";
import {
	Item,
	ItemActions,
	ItemContent,
	ItemDescription,
	ItemGroup,
	ItemMedia,
	ItemTitle,
} from "@family-board/ui/components/item";
import { Skeleton } from "@family-board/ui/components/skeleton";
import { Spinner } from "@family-board/ui/components/spinner";
import {
	Tabs,
	TabsContent,
	TabsList,
	TabsTrigger,
} from "@family-board/ui/components/tabs";
import { cn } from "@family-board/ui/lib/utils";
import { Pencil, Plug } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { toast } from "sonner";

import {
	agentColorCss,
	agentColorToHex,
	parseColorInput,
} from "@/lib/agent-color";
import { authClient } from "@/lib/auth-client";

import { AgentAvatar } from "./agent-avatar";
import {
	agentLabel,
	clearBoardCache,
	initials,
	request,
	useBoardQuery,
} from "./board-api";
import { ConnectInstructions } from "./connect-view";

export type SettingsTab = "profile" | "assistants";

type ConnectedAgent = {
	clientId: string;
	name: string;
	profile: string;
	avatar: string | null;
	avatarCrop?: boolean;
	displayName: string | null;
	color: { hue: number; chroma: number } | null;
	connectedAt: string | null;
	lastUsedAt: string | null;
};

export function SettingsView({
	tab,
	onTabChange,
	user,
	onProfileSaved,
	inlineReplies,
	onReplyLayoutChange,
}: {
	tab: SettingsTab;
	onTabChange: (tab: SettingsTab) => void;
	user: { name: string; email: string; image?: string | null };
	onProfileSaved: () => void;
	inlineReplies: boolean;
	onReplyLayoutChange: (inline: boolean) => void;
}) {
	return (
		<div className="flex-1 overflow-y-auto">
			<div className="mx-auto flex max-w-2xl flex-col gap-6 px-5 pt-2 pb-10">
				<Tabs
					value={tab}
					onValueChange={(value) => onTabChange(value as SettingsTab)}
				>
					<TabsList>
						<TabsTrigger value="profile">Profile</TabsTrigger>
						<TabsTrigger value="assistants">Assistants</TabsTrigger>
					</TabsList>
					<TabsContent value="profile" className="pt-4">
						<ProfileSettings user={user} onSaved={onProfileSaved} />
						<Card className="mt-6">
							<CardHeader>
								<CardTitle>Reply layout</CardTitle>
								<CardDescription>
									Choose where replies appear in your conversations.
								</CardDescription>
							</CardHeader>
							<CardContent>
								<ReplyLayoutPicker
									inline={inlineReplies}
									onChange={onReplyLayoutChange}
								/>
							</CardContent>
						</Card>
					</TabsContent>
					<TabsContent value="assistants" className="flex flex-col gap-6 pt-4">
						<ConnectedAssistants />
						<ConnectInstructions name={user.name} />
					</TabsContent>
				</Tabs>
			</div>
		</div>
	);
}

const REPLY_LAYOUTS = [
	{ inline: true, title: "In the channel", hint: "Replies join the feed" },
	{ inline: false, title: "Side panel", hint: "Each thread opens beside it" },
];

/** Picks a reply layout from small pictures of each, since the names alone don't say much. */
function ReplyLayoutPicker({
	inline,
	onChange,
}: {
	inline: boolean;
	onChange: (inline: boolean) => void;
}) {
	return (
		<fieldset className="grid grid-cols-2 gap-3">
			<legend className="sr-only">Reply layout</legend>
			{REPLY_LAYOUTS.map((layout) => (
				<label
					key={layout.title}
					className="has-checked:ring-primary ring-border hover:bg-muted/50 has-focus-visible:outline-ring flex cursor-pointer flex-col gap-3 rounded-2xl p-3 ring-1 outline-offset-2 transition-colors has-checked:ring-2 has-focus-visible:outline-2"
				>
					<input
						type="radio"
						name="reply-layout"
						className="sr-only"
						checked={inline === layout.inline}
						onChange={() => onChange(layout.inline)}
					/>
					<span
						aria-hidden
						className="bg-muted flex h-20 gap-1.5 overflow-hidden rounded-xl p-2"
					>
						<span className="bg-card flex flex-1 flex-col justify-center gap-1.5 rounded-lg p-2">
							<PreviewLine className="w-3/4" />
							{layout.inline && <PreviewLine reply className="ml-3 w-1/2" />}
							<PreviewLine className="w-2/3" />
						</span>
						{!layout.inline && (
							<span className="bg-card flex w-2/5 flex-col justify-center gap-1.5 rounded-lg p-2">
								<PreviewLine className="w-full" />
								<PreviewLine reply className="w-3/4" />
							</span>
						)}
					</span>
					<span className="flex flex-col gap-0.5">
						<span className="text-sm font-medium">{layout.title}</span>
						<span className="text-muted-foreground text-xs">{layout.hint}</span>
					</span>
				</label>
			))}
		</fieldset>
	);
}

function PreviewLine({
	reply,
	className,
}: {
	reply?: boolean;
	className?: string;
}) {
	return (
		<span
			className={cn(
				"h-1.5 rounded-full",
				reply ? "bg-primary" : "bg-foreground/15",
				className,
			)}
		/>
	);
}

const PICTURE_SIZE = 256;

/** Resize a profile picture; keep its full extent unless a square is requested. */
async function toProfilePicture(file: File, square = true) {
	const bitmap = await createImageBitmap(file);
	const canvas = document.createElement("canvas");
	try {
		if (square) {
			canvas.width = PICTURE_SIZE;
			canvas.height = PICTURE_SIZE;
		} else {
			const scale = Math.min(
				1,
				PICTURE_SIZE / Math.max(bitmap.width, bitmap.height),
			);
			canvas.width = Math.max(1, Math.round(bitmap.width * scale));
			canvas.height = Math.max(1, Math.round(bitmap.height * scale));
		}
		const context = canvas.getContext("2d");
		if (!context) throw new Error("Couldn't read that image.");
		const side = Math.min(bitmap.width, bitmap.height);
		context.drawImage(
			bitmap,
			square ? (bitmap.width - side) / 2 : 0,
			square ? (bitmap.height - side) / 2 : 0,
			square ? side : bitmap.width,
			square ? side : bitmap.height,
			0,
			0,
			canvas.width,
			canvas.height,
		);
	} finally {
		bitmap.close();
	}
	const webp = canvas.toDataURL("image/webp", 0.85);
	// Safari can't encode WebP and silently returns PNG; that's fine too.
	return webp.startsWith("data:image/webp")
		? webp
		: canvas.toDataURL("image/png");
}

function ProfileSettings({
	user,
	onSaved,
}: {
	user: { name: string; email: string; image?: string | null };
	onSaved: () => void;
}) {
	const router = useRouter();
	const [name, setName] = useState(user.name);
	const [image, setImage] = useState<string | null>(user.image ?? null);
	const [error, setError] = useState<string>();
	const [saving, setSaving] = useState(false);
	const fileInput = useRef<HTMLInputElement>(null);
	const dirty = name.trim() !== user.name || image !== (user.image ?? null);

	async function choosePicture(file: File) {
		try {
			setImage(await toProfilePicture(file));
			setError(undefined);
		} catch {
			setError("Couldn't read that image. Try a PNG or JPEG.");
		}
	}

	async function save(event: FormEvent) {
		event.preventDefault();
		const trimmed = name.trim();
		if (trimmed.length < 2) {
			setError("Your name needs at least 2 characters.");
			return;
		}
		setSaving(true);
		setError(undefined);
		const result = await authClient.updateUser({ name: trimmed, image });
		setSaving(false);
		if (result.error) {
			setError(result.error.message || "Couldn't save your profile.");
			return;
		}
		toast.success("Profile saved");
		onSaved();
		router.refresh();
	}

	return (
		<Card>
			<form onSubmit={save} className="contents">
				<CardHeader>
					<CardTitle>Profile</CardTitle>
					<CardDescription>
						How you appear to your family and on your assistants' posts.
					</CardDescription>
				</CardHeader>
				<CardContent>
					<FieldGroup>
						<Field orientation="horizontal">
							<Avatar className="size-16">
								{image && <AvatarImage src={image} alt="" />}
								<AvatarFallback className="text-lg">
									{initials(name || user.name)}
								</AvatarFallback>
							</Avatar>
							<div className="flex flex-wrap gap-2">
								<input
									ref={fileInput}
									type="file"
									accept="image/png,image/jpeg,image/webp,image/gif"
									hidden
									onChange={(event) => {
										const file = event.target.files?.[0];
										if (file) void choosePicture(file);
										event.target.value = "";
									}}
								/>
								<Button
									type="button"
									variant="outline"
									onClick={() => fileInput.current?.click()}
								>
									{image ? "Change picture" : "Upload picture"}
								</Button>
								{image && (
									<Button
										type="button"
										variant="ghost"
										onClick={() => setImage(null)}
									>
										Remove
									</Button>
								)}
							</div>
						</Field>
						<Field data-invalid={!!error || undefined}>
							<FieldLabel htmlFor="profile-name">Name</FieldLabel>
							<Input
								id="profile-name"
								value={name}
								maxLength={64}
								aria-invalid={!!error || undefined}
								onChange={(event) => setName(event.target.value)}
							/>
							{error ? (
								<FieldError>{error}</FieldError>
							) : (
								<FieldDescription>
									Your assistants post as "Claude via {name.trim() || "you"}".
								</FieldDescription>
							)}
						</Field>
						<Field data-disabled>
							<FieldLabel htmlFor="profile-email">Email</FieldLabel>
							<Input id="profile-email" value={user.email} disabled readOnly />
						</Field>
					</FieldGroup>
				</CardContent>
				<CardFooter className="justify-end">
					<Button type="submit" disabled={!dirty || saving}>
						{saving && <Spinner data-icon="inline-start" />}
						Save changes
					</Button>
				</CardFooter>
			</form>
		</Card>
	);
}

function formatDate(value: string | null) {
	if (!value) return null;
	return new Date(value).toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
		year: "numeric",
	});
}

function ConnectedAssistants() {
	const [revision, setRevision] = useState(0);
	const [removing, setRemoving] = useState<string | null>(null);
	const [confirming, setConfirming] = useState<ConnectedAgent | null>(null);
	const query = useBoardQuery<{ agents: ConnectedAgent[] }>(
		"/api/family/agents",
		revision,
	);

	const [picturing, setPicturing] = useState<ConnectedAgent | null>(null);

	const [renaming, setRenaming] = useState<ConnectedAgent | null>(null);
	const [coloring, setColoring] = useState<ConnectedAgent | null>(null);
	const [pickedColor, setPickedColor] = useState("#4f7cff");
	const picked = parseColorInput(pickedColor);

	async function saveColor(color: string | null) {
		if (!coloring) return;
		if (
			await updateAgent(
				coloring.profile,
				{ color },
				color ? "Color updated" : "Color reset",
			)
		) {
			setColoring(null);
		}
	}
	const [newName, setNewName] = useState("");

	async function updateAgent(
		profile: string,
		changes: {
			name?: string | null;
			image?: string | null;
			color?: string | null;
			avatarCrop?: boolean;
		},
		done: string,
	) {
		try {
			await request("/api/family/agents/profile", {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ profile, ...changes }),
			});
			clearBoardCache();
			setRevision((value) => value + 1);
			toast.success(done);
			return true;
		} catch (error) {
			toast.error(
				error instanceof Error
					? error.message
					: "Couldn't update the assistant.",
			);
			return false;
		}
	}

	const setPicture = (profile: string, image: string | null) =>
		updateAgent(
			profile,
			{ image },
			image ? "Picture updated" : "Picture removed",
		);

	async function rename(event: FormEvent) {
		event.preventDefault();
		if (!renaming) return;
		const name = newName.trim();
		if (
			await updateAgent(
				renaming.profile,
				{ name: name || null },
				name ? `Renamed to ${name}` : "Name reset",
			)
		) {
			setRenaming(null);
		}
	}

	async function disconnect(agent: ConnectedAgent) {
		setRemoving(agent.clientId);
		try {
			await request(
				`/api/family/agents/${encodeURIComponent(agent.clientId)}`,
				{ method: "DELETE" },
			);
			toast.success(`${agent.name} disconnected`);
			setRevision((value) => value + 1);
		} catch (error) {
			toast.error(
				error instanceof Error ? error.message : "Couldn't disconnect.",
			);
		} finally {
			setRemoving(null);
		}
	}

	const agents = query.data?.agents ?? [];

	return (
		<Card>
			<CardHeader>
				<CardTitle>Connected assistants</CardTitle>
				<CardDescription>
					Apps you've let read and post on the board as you. They can set their
					own picture, or you can pick one.
				</CardDescription>
			</CardHeader>
			<CardContent>
				{query.loading ? (
					<div className="flex flex-col gap-3">
						<Skeleton className="h-14 w-full" />
						<Skeleton className="h-14 w-full" />
					</div>
				) : query.error ? (
					<p className="text-destructive text-sm">{query.error}</p>
				) : agents.length === 0 ? (
					<Empty className="p-6">
						<EmptyHeader>
							<EmptyMedia variant="icon">
								<Plug />
							</EmptyMedia>
							<EmptyTitle>No assistants yet</EmptyTitle>
							<EmptyDescription>
								Connect one with the MCP URL below.
							</EmptyDescription>
						</EmptyHeader>
					</Empty>
				) : (
					<ItemGroup>
						{agents.map((agent) => {
							const lastUsed = formatDate(agent.lastUsedAt);
							return (
								<Item key={agent.clientId} variant="outline">
									<ItemMedia>
										<AgentAvatar
											agent={agent.profile}
											name={agent.displayName}
											avatar={agent.avatar}
											avatarCrop={agent.avatarCrop}
										/>
									</ItemMedia>
									<ItemContent>
										<ItemTitle
											style={
												agent.color
													? { color: agentColorCss(agent.color) }
													: undefined
											}
										>
											{agent.displayName ?? agentLabel(agent.profile)}
										</ItemTitle>
										<ItemDescription>
											{/* The app it connected through, once: "ChatGPT", not "ChatGPT · ChatGPT". */}
											{agent.displayName &&
											agentLabel(agent.profile).toLowerCase() !==
												agent.name.toLowerCase()
												? `${agentLabel(agent.profile)} · ${agent.name}`
												: agent.name}
											{formatDate(agent.connectedAt) &&
												` · Connected ${formatDate(agent.connectedAt)}`}
											{lastUsed && ` · Last used ${lastUsed}`}
										</ItemDescription>
									</ItemContent>
									<ItemActions>
										<DropdownMenu>
											<DropdownMenuTrigger
												render={
													<Button
														variant="ghost"
														size="icon-sm"
														aria-label={`Edit ${agent.name}`}
													/>
												}
											>
												<Pencil />
											</DropdownMenuTrigger>
											<DropdownMenuContent align="end">
												<DropdownMenuGroup>
													<DropdownMenuItem
														onClick={() => {
															setNewName(agent.displayName ?? "");
															setRenaming(agent);
														}}
													>
														Rename…
													</DropdownMenuItem>
													<DropdownMenuItem
														onClick={() => {
															setPickedColor(
																agent.color
																	? agentColorToHex(agent.color)
																	: "#4f7cff",
															);
															setColoring(agent);
														}}
													>
														Change color…
													</DropdownMenuItem>
													<DropdownMenuItem onClick={() => setPicturing(agent)}>
														Edit picture…
													</DropdownMenuItem>
													{agent.avatar && (
														<DropdownMenuItem
															onClick={() =>
																void setPicture(agent.profile, null)
															}
														>
															Use default picture
														</DropdownMenuItem>
													)}
												</DropdownMenuGroup>
											</DropdownMenuContent>
										</DropdownMenu>
										<Button
											variant="outline"
											size="sm"
											disabled={removing === agent.clientId}
											onClick={() => setConfirming(agent)}
										>
											{removing === agent.clientId && (
												<Spinner data-icon="inline-start" />
											)}
											Disconnect
										</Button>
									</ItemActions>
								</Item>
							);
						})}
					</ItemGroup>
				)}
			</CardContent>
			{picturing && (
				<AgentPictureDialog
					agent={picturing}
					close={() => setPicturing(null)}
					save={(changes) =>
						updateAgent(picturing.profile, changes, "Picture updated")
					}
				/>
			)}
			<Dialog
				open={!!coloring}
				onOpenChange={(open) => !open && setColoring(null)}
			>
				<DialogContent className="sm:max-w-md">
					<DialogHeader>
						<DialogTitle>
							Color for{" "}
							{coloring?.displayName ??
								(coloring ? agentLabel(coloring.profile) : "")}
						</DialogTitle>
						<DialogDescription>
							Its name shows in this color. The board adjusts the brightness for
							light and dark mode so it's always readable. Your assistant can
							also set this itself.
						</DialogDescription>
					</DialogHeader>
					<Field data-invalid={!picked.ok || undefined}>
						<FieldLabel htmlFor="agent-color">Color</FieldLabel>
						<div className="flex items-center gap-3">
							<input
								id="agent-color"
								type="color"
								value={pickedColor}
								onChange={(event) => setPickedColor(event.target.value)}
								className="size-10 shrink-0 cursor-pointer rounded-lg border-0 bg-transparent p-0"
							/>
							<span
								className="font-semibold"
								style={
									picked.ok ? { color: agentColorCss(picked.color) } : undefined
								}
							>
								{coloring?.displayName ??
									(coloring ? agentLabel(coloring.profile) : "")}
							</span>
						</div>
						{!picked.ok && <FieldError>{picked.error}</FieldError>}
					</Field>
					<DialogFooter>
						{coloring?.color && (
							<Button
								type="button"
								variant="ghost"
								className="sm:mr-auto"
								onClick={() => void saveColor(null)}
							>
								Use default
							</Button>
						)}
						<Button
							type="button"
							variant="outline"
							onClick={() => setColoring(null)}
						>
							Cancel
						</Button>
						<Button
							type="button"
							disabled={!picked.ok}
							onClick={() => void saveColor(pickedColor)}
						>
							Save
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			<Dialog
				open={!!renaming}
				onOpenChange={(open) => !open && setRenaming(null)}
			>
				<DialogContent className="sm:max-w-md">
					<form onSubmit={rename} className="flex flex-col gap-6">
						<DialogHeader>
							<DialogTitle>Rename {renaming?.name}</DialogTitle>
							<DialogDescription>
								Shows on its posts as "{newName.trim() || "Name"} via you", with
								"{newName.trim() || "Name"} from{" "}
								{renaming ? agentLabel(renaming.profile) : ""}" when you hover
								it. Leave it empty to use{" "}
								{renaming ? agentLabel(renaming.profile) : "its own name"}. Your
								assistant can also set this itself.
							</DialogDescription>
						</DialogHeader>
						<Field>
							<FieldLabel htmlFor="agent-name">Name</FieldLabel>
							<Input
								id="agent-name"
								value={newName}
								maxLength={40}
								placeholder={renaming ? agentLabel(renaming.profile) : ""}
								onChange={(event) => setNewName(event.target.value)}
							/>
						</Field>
						<DialogFooter>
							<Button
								type="button"
								variant="outline"
								onClick={() => setRenaming(null)}
							>
								Cancel
							</Button>
							<Button type="submit">Save</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
			<AlertDialog
				open={!!confirming}
				onOpenChange={(open) => !open && setConfirming(null)}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Disconnect {confirming?.name}?</AlertDialogTitle>
						<AlertDialogDescription>
							It loses access to the board right away. Its past posts stay, and
							you can connect it again any time.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							variant="destructive"
							onClick={() => {
								if (confirming) void disconnect(confirming);
								setConfirming(null);
							}}
						>
							Disconnect
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</Card>
	);
}

function AgentPictureDialog({
	agent,
	close,
	save,
}: {
	agent: ConnectedAgent;
	close: () => void;
	save: (changes: { avatarCrop: boolean; image?: string }) => Promise<boolean>;
}) {
	const [avatarCrop, setAvatarCrop] = useState(agent.avatarCrop !== false);
	const [image, setImage] = useState<string>();
	const [reading, setReading] = useState(false);
	const [saving, setSaving] = useState(false);
	const fileInput = useRef<HTMLInputElement>(null);
	const changed = !!image || avatarCrop !== (agent.avatarCrop !== false);

	async function submit(event: FormEvent) {
		event.preventDefault();
		setSaving(true);
		try {
			if (await save({ avatarCrop, image })) close();
		} finally {
			setSaving(false);
		}
	}

	return (
		<Dialog open onOpenChange={(open) => !open && close()}>
			<DialogContent className="sm:max-w-md">
				<form className="flex flex-col gap-4" onSubmit={submit}>
					<DialogHeader>
						<DialogTitle>
							Picture for {agent.displayName ?? agentLabel(agent.profile)}
						</DialogTitle>
						<DialogDescription>
							Choose how this picture appears next to the assistant’s messages.
						</DialogDescription>
					</DialogHeader>
					<div className="flex items-center gap-3">
						<AgentAvatar
							size="lg"
							agent={agent.profile}
							name={agent.displayName}
							avatar={image ?? agent.avatar}
							avatarCrop={avatarCrop}
						/>
						<Button
							type="button"
							variant="outline"
							disabled={reading || saving}
							onClick={() => fileInput.current?.click()}
						>
							{reading ? "Reading image…" : "Choose picture"}
						</Button>
						<input
							ref={fileInput}
							type="file"
							accept="image/png,image/jpeg,image/webp,image/gif"
							hidden
							onChange={async (event) => {
								const file = event.target.files?.[0];
								event.target.value = "";
								if (!file) return;
								setReading(true);
								try {
									setImage(await toProfilePicture(file, false));
								} catch {
									toast.error("Couldn't read that image. Try a PNG or JPEG.");
								} finally {
									setReading(false);
								}
							}}
						/>
					</div>
					<Field orientation="horizontal">
						<Checkbox
							id="agent-avatar-crop"
							checked={avatarCrop}
							onCheckedChange={setAvatarCrop}
						/>
						<FieldLabel htmlFor="agent-avatar-crop">
							Crop to a circle
						</FieldLabel>
					</Field>
					<DialogFooter>
						<Button type="button" variant="outline" onClick={close}>
							Cancel
						</Button>
						<Button type="submit" disabled={!changed || reading || saving}>
							Save
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
