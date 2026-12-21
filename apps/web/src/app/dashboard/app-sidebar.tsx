"use client";

import {
	DndContext,
	type DragEndEvent,
	DragOverlay,
	PointerSensor,
	TouchSensor,
	useDraggable,
	useDroppable,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	Avatar,
	AvatarFallback,
	AvatarImage,
} from "@family-board/ui/components/avatar";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
	DropdownMenuTrigger,
} from "@family-board/ui/components/dropdown-menu";
import {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupAction,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarMenu,
	SidebarMenuBadge,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuSkeleton,
	useSidebar,
} from "@family-board/ui/components/sidebar";
import {
	ChevronsUpDown,
	Hash,
	House,
	ListTodo,
	LockKeyhole,
	LogOut,
	Plug,
	Plus,
	RefreshCw,
	Settings,
	SunMoon,
} from "lucide-react";
import { useTheme } from "next-themes";
import { useId, useState } from "react";

import { authClient } from "@/lib/auth-client";
import {
	type Channel,
	channelLabel,
	initials,
	prefetchBoard,
} from "./board-api";
import { MemberAvatar } from "./direct-messages";
import type { LiveStatus } from "./live";
import type { SettingsTab } from "./settings-view";

type SidebarUser = { name: string; email: string; image?: string | null };

export function AppSidebar({
	channels,
	channelLabels,
	directMessages,
	onNewDM,
	activeChannel,
	view,
	settingsTab,
	inlineReplies,
	loading,
	error,
	disabled,
	user,
	onSelectChannel,
	onReorderChannel,
	onNewChannel,
	onOpenSettings,
	live,
	openTasks,
	onOpenTasks,
	onRetry,
}: {
	channels: string[];
	directMessages: Channel[];
	onNewDM: () => void;
	channelLabels: Record<string, string>;
	activeChannel: string;
	view: "board" | "tasks" | "settings";
	settingsTab: SettingsTab;
	inlineReplies: boolean;
	live: LiveStatus;
	openTasks: number;
	onOpenTasks: () => void;
	loading: boolean;
	error?: string;
	disabled: boolean;
	user: SidebarUser;
	onSelectChannel: (path: string) => void;
	onReorderChannel?: (from: string, to: string) => void;
	onNewChannel: () => void;
	onOpenSettings: (tab: SettingsTab) => void;
	onRetry: () => void;
}) {
	const { isMobile, setOpenMobile } = useSidebar();
	const dndId = useId();
	const [draggingChannel, setDraggingChannel] = useState<string | null>(null);
	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
		useSensor(TouchSensor, {
			activationConstraint: { delay: 200, tolerance: 5 },
		}),
	);
	const close = () => {
		if (isMobile) setOpenMobile(false);
	};

	function handleDragEnd(event: DragEndEvent) {
		setDraggingChannel(null);
		const from = String(event.active.id);
		const to = event.over ? String(event.over.id) : null;
		if (to && from !== to) {
			onReorderChannel?.(from, to);
		}
	}

	return (
		<Sidebar variant="inset">
			<SidebarHeader>
				<SidebarMenu>
					<SidebarMenuItem>
						<SidebarMenuButton size="lg" className="pointer-events-none">
							<div className="bg-primary text-primary-foreground flex aspect-square size-8 items-center justify-center rounded-lg">
								<House className="size-4" />
							</div>
							<div className="grid flex-1 text-left text-sm leading-tight">
								<span className="truncate font-semibold">Family Board</span>
								<span className="text-muted-foreground truncate text-xs">
									{live === "live"
										? "Live"
										: live === "connecting"
											? "Connecting…"
											: "Offline"}
								</span>
							</div>
						</SidebarMenuButton>
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarHeader>
			<SidebarContent>
				<SidebarGroup>
					<SidebarGroupLabel>Channels</SidebarGroupLabel>
					<SidebarGroupAction
						title="New channel"
						disabled={disabled}
						onClick={() => {
							close();
							onNewChannel();
						}}
					>
						<Plus />
						<span className="sr-only">New channel</span>
					</SidebarGroupAction>
					<SidebarGroupContent>
						<DndContext
							id={dndId}
							sensors={sensors}
							onDragStart={(event) =>
								setDraggingChannel(String(event.active.id))
							}
							onDragCancel={() => setDraggingChannel(null)}
							onDragEnd={handleDragEnd}
						>
							<SidebarMenu>
								{channels.map((path) => (
									<DraggableChannelItem
										key={path}
										path={path}
										label={channelLabels[path]}
										active={view === "board" && activeChannel === path}
										disabled={disabled}
										dragging={draggingChannel === path}
										inlineReplies={inlineReplies}
										onSelect={() => {
											onSelectChannel(path);
											close();
										}}
									/>
								))}
								{loading &&
									Array.from({ length: 3 }, (_, index) => (
										<SidebarMenuItem key={index}>
											<SidebarMenuSkeleton showIcon />
										</SidebarMenuItem>
									))}
								{error && (
									<SidebarMenuItem>
										<SidebarMenuButton
											onClick={onRetry}
											className="text-muted-foreground"
										>
											<RefreshCw />
											<span>Couldn't sync · Retry</span>
										</SidebarMenuButton>
									</SidebarMenuItem>
								)}
							</SidebarMenu>
							<DragOverlay dropAnimation={null}>
								{draggingChannel ? (
									<div className="bg-sidebar-accent text-sidebar-accent-foreground ring-sidebar-border flex h-8 items-center gap-2 rounded-md px-2 text-sm font-medium shadow-md ring-1">
										{channelLabels[draggingChannel] ? (
											<LockKeyhole className="size-4 shrink-0 opacity-70" />
										) : (
											<Hash className="size-4 shrink-0 opacity-70" />
										)}
										<span className="truncate">
											{channelLabel(draggingChannel, channelLabels)}
										</span>
									</div>
								) : null}
							</DragOverlay>
						</DndContext>
					</SidebarGroupContent>
				</SidebarGroup>
				<SidebarGroup>
					<SidebarGroupLabel>Direct messages</SidebarGroupLabel>
					<SidebarGroupAction
						title="New direct message"
						disabled={disabled}
						onClick={() => {
							close();
							onNewDM();
						}}
					>
						<Plus />
						<span className="sr-only">New direct message</span>
					</SidebarGroupAction>
					<SidebarGroupContent>
						<SidebarMenu>
							{directMessages.map((dm) => (
								<SidebarMenuItem key={dm.path}>
									<SidebarMenuButton
										isActive={view === "board" && activeChannel === dm.path}
										disabled={disabled}
										onClick={() => {
											onSelectChannel(dm.path);
											close();
										}}
									>
										{/* Same footprint as the 16px icons above, so names line up. */}
										<MemberAvatar person={dm} className="-mx-1" />
										<span>{dm.name}</span>
									</SidebarMenuButton>
								</SidebarMenuItem>
							))}
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>
				<SidebarGroup>
					<SidebarGroupContent>
						<SidebarMenu>
							<SidebarMenuItem>
								<SidebarMenuButton
									isActive={view === "tasks"}
									disabled={disabled}
									onClick={() => {
										onOpenTasks();
										close();
									}}
									onPointerEnter={() => prefetchBoard("/api/family/tasks")}
								>
									<ListTodo />
									<span>Tasks</span>
								</SidebarMenuButton>
								{openTasks > 0 && (
									<SidebarMenuBadge className="-translate-y-1/2 peer-data-[size=default]/menu-button:top-1/2">
										{openTasks}
									</SidebarMenuBadge>
								)}
							</SidebarMenuItem>
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>
				<SidebarGroup>
					<SidebarGroupLabel>Assistants</SidebarGroupLabel>
					<SidebarGroupContent>
						<SidebarMenu>
							<SidebarMenuItem>
								<SidebarMenuButton
									isActive={view === "settings" && settingsTab === "assistants"}
									disabled={disabled}
									onClick={() => {
										onOpenSettings("assistants");
										close();
									}}
								>
									<Plug />
									<span>Your assistants</span>
								</SidebarMenuButton>
							</SidebarMenuItem>
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>
			</SidebarContent>
			<SidebarFooter>
				<UserMenu user={user} onOpenSettings={onOpenSettings} />
			</SidebarFooter>
		</Sidebar>
	);
}

function UserMenu({
	user,
	onOpenSettings,
}: {
	user: SidebarUser;
	onOpenSettings: (tab: SettingsTab) => void;
}) {
	const { isMobile } = useSidebar();
	const { theme, setTheme } = useTheme();

	return (
		<SidebarMenu>
			<SidebarMenuItem>
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<SidebarMenuButton
								size="lg"
								className="data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground"
							/>
						}
					>
						<Avatar>
							{user.image && <AvatarImage src={user.image} alt="" />}
							<AvatarFallback>{initials(user.name)}</AvatarFallback>
						</Avatar>
						<div className="grid flex-1 text-left text-sm leading-tight">
							<span className="truncate font-medium">{user.name}</span>
							<span className="text-muted-foreground truncate text-xs">
								{user.email}
							</span>
						</div>
						<ChevronsUpDown className="ml-auto" />
					</DropdownMenuTrigger>
					<DropdownMenuContent
						className="min-w-56"
						side={isMobile ? "bottom" : "right"}
						align="end"
					>
						<DropdownMenuGroup>
							<DropdownMenuLabel className="truncate">
								{user.email}
							</DropdownMenuLabel>
						</DropdownMenuGroup>
						<DropdownMenuSeparator />
						<DropdownMenuGroup>
							<DropdownMenuItem onClick={() => onOpenSettings("profile")}>
								<Settings />
								Settings
							</DropdownMenuItem>
							<DropdownMenuSub>
								<DropdownMenuSubTrigger>
									<SunMoon />
									Theme
								</DropdownMenuSubTrigger>
								<DropdownMenuSubContent>
									<DropdownMenuRadioGroup
										value={theme ?? "system"}
										onValueChange={(value) => setTheme(String(value))}
									>
										<DropdownMenuRadioItem value="light">
											Light
										</DropdownMenuRadioItem>
										<DropdownMenuRadioItem value="dark">
											Dark
										</DropdownMenuRadioItem>
										<DropdownMenuRadioItem value="system">
											System
										</DropdownMenuRadioItem>
									</DropdownMenuRadioGroup>
								</DropdownMenuSubContent>
							</DropdownMenuSub>
						</DropdownMenuGroup>
						<DropdownMenuSeparator />
						<DropdownMenuGroup>
							<DropdownMenuItem
								variant="destructive"
								onClick={() =>
									authClient.signOut({
										// Leave all cached conversations behind when switching accounts.
										fetchOptions: {
											onSuccess: () => window.location.replace("/login"),
										},
									})
								}
							>
								<LogOut />
								Sign out
							</DropdownMenuItem>
						</DropdownMenuGroup>
					</DropdownMenuContent>
				</DropdownMenu>
			</SidebarMenuItem>
		</SidebarMenu>
	);
}

function DraggableChannelItem({
	path,
	label,
	active,
	disabled,
	dragging,
	inlineReplies,
	onSelect,
}: {
	path: string;
	label?: string;
	active: boolean;
	disabled: boolean;
	dragging: boolean;
	inlineReplies: boolean;
	onSelect: () => void;
}) {
	const {
		attributes,
		listeners,
		setNodeRef: setDragRef,
	} = useDraggable({ id: path, disabled });
	const { isOver, setNodeRef: setDropRef } = useDroppable({ id: path });
	const prefetch = () =>
		prefetchBoard(
			`/api/family/threads?channel=${encodeURIComponent(path)}${inlineReplies ? "&replies=inline" : ""}`,
		);

	return (
		<SidebarMenuItem
			ref={(node) => {
				setDragRef(node);
				setDropRef(node);
			}}
			className={
				dragging
					? "opacity-40"
					: isOver
						? "ring-sidebar-primary/80 rounded-md ring-2 ring-inset"
						: undefined
			}
		>
			<SidebarMenuButton
				isActive={active}
				disabled={disabled}
				onClick={onSelect}
				onPointerEnter={prefetch}
				onFocus={prefetch}
				{...listeners}
				{...attributes}
			>
				{label ? <LockKeyhole /> : <Hash />}
				<span>{label ?? channelLabel(path)}</span>
			</SidebarMenuButton>
		</SidebarMenuItem>
	);
}
