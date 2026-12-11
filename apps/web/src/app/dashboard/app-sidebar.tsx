"use client";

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
	LogOut,
	Plug,
	Plus,
	RefreshCw,
	Settings,
	SunMoon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";

import { authClient } from "@/lib/auth-client";

import { initials, prefetchBoard } from "./board-api";
import type { LiveStatus } from "./live";
import type { SettingsTab } from "./settings-view";

type SidebarUser = { name: string; email: string; image?: string | null };

export function AppSidebar({
	channels,
	activeChannel,
	view,
	loading,
	error,
	disabled,
	user,
	onSelectChannel,
	onNewChannel,
	onOpenSettings,
	live,
	openTasks,
	onOpenTasks,
	onRetry,
}: {
	channels: string[];
	activeChannel: string;
	view: "board" | "tasks" | "settings";
	live: LiveStatus;
	openTasks: number;
	onOpenTasks: () => void;
	loading: boolean;
	error?: string;
	disabled: boolean;
	user: SidebarUser;
	onSelectChannel: (path: string) => void;
	onNewChannel: () => void;
	onOpenSettings: (tab: SettingsTab) => void;
	onRetry: () => void;
}) {
	const { isMobile, setOpenMobile } = useSidebar();
	const close = () => {
		if (isMobile) setOpenMobile(false);
	};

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
						<SidebarMenu>
							{channels.map((path) => (
								<SidebarMenuItem key={path}>
									<SidebarMenuButton
										isActive={view === "board" && activeChannel === path}
										disabled={disabled}
										onClick={() => {
											onSelectChannel(path);
											close();
										}}
										onPointerEnter={() =>
											prefetchBoard(
												`/api/family/threads?channel=${encodeURIComponent(path)}`,
											)
										}
										onFocus={() =>
											prefetchBoard(
												`/api/family/threads?channel=${encodeURIComponent(path)}`,
											)
										}
									>
										<Hash />
										<span>{path}</span>
									</SidebarMenuButton>
								</SidebarMenuItem>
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
									isActive={view === "settings"}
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
	const router = useRouter();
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
										fetchOptions: { onSuccess: () => router.push("/login") },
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
