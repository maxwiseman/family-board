"use client";

import { Popover as Primitive } from "@base-ui/react/popover";
import { cn } from "cn";

export const Popover = Primitive.Root;
export const PopoverTrigger = Primitive.Trigger;
export const PopoverTitle = Primitive.Title;

export function PopoverContent({
	className,
	align = "end",
	side = "bottom",
	sideOffset = 6,
	...props
}: Primitive.Popup.Props &
	Pick<Primitive.Positioner.Props, "align" | "side" | "sideOffset">) {
	return (
		<Primitive.Portal>
			<Primitive.Positioner
				align={align}
				side={side}
				sideOffset={sideOffset}
				className="z-50"
			>
				<Primitive.Popup
					className={cn(
						"bg-popover text-popover-foreground rounded-xl border shadow-lg outline-none",
						className,
					)}
					{...props}
				/>
			</Primitive.Positioner>
		</Primitive.Portal>
	);
}
