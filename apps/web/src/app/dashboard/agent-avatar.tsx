"use client";

import {
	Avatar,
	AvatarFallback,
	AvatarImage,
} from "@family-board/ui/components/avatar";
import { cn } from "@family-board/ui/lib/utils";
import { Bot } from "lucide-react";

import { agentLogo, logoPadding } from "./board-api";

/** Show a custom image as a circle or fit it without a mask or a decorative ring. */
export function AgentAvatar({
	agent,
	name,
	avatar,
	avatarCrop,
	size = "default",
	className,
	fallbackClassName,
}: {
	agent: string;
	/** The name the agent gave itself, which can pick its logo. */
	name?: string | null;
	avatar?: string | null;
	avatarCrop?: boolean;
	size?: "sm" | "default" | "lg";
	className?: string;
	fallbackClassName?: string;
}) {
	const src = avatar || agentLogo(agent, name);
	const uncropped = !!avatar && avatarCrop === false;
	return (
		<Avatar
			size={size}
			className={cn(uncropped && "rounded-none after:hidden", className)}
		>
			{src && (
				<AvatarImage
					src={src}
					alt=""
					className={
						uncropped
							? "rounded-none object-contain"
							: avatar
								? undefined
								: logoPadding(src, size === "sm" ? "p-0.5" : "p-1")
					}
				/>
			)}
			<AvatarFallback className={fallbackClassName}>
				<Bot className={size === "sm" ? "size-3.5" : "size-4"} />
			</AvatarFallback>
		</Avatar>
	);
}
