"use client";

import { cn } from "@family-board/ui/lib/utils";
import { useLayoutEffect, useRef, useState } from "react";

let canvas: HTMLCanvasElement | undefined;

/** The rendered width of `text` in `element`'s font. */
function textWidth(text: string, element: HTMLElement) {
	canvas ??= document.createElement("canvas");
	const context = canvas.getContext("2d");
	if (!context) return 0;
	const style = getComputedStyle(element);
	context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
	return context.measureText(text).width;
}

/**
 * Shows the first of `candidates` (longest first) that fits on one line in the space it's
 * given, re-checking as that space changes. The last candidate truncates if even it won't fit.
 */
export function FittingText({
	candidates,
	className,
}: {
	candidates: string[];
	className?: string;
}) {
	const ref = useRef<HTMLSpanElement>(null);
	const [index, setIndex] = useState(0);
	const key = candidates.join("\u0000");

	// biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands in for `candidates`.
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		const fit = () => {
			const available = element.clientWidth;
			const found = candidates.findIndex(
				(text) => textWidth(text, element) <= available + 0.5,
			);
			setIndex(found === -1 ? candidates.length - 1 : found);
		};
		fit();
		const observer = new ResizeObserver(fit);
		observer.observe(element);
		return () => observer.disconnect();
	}, [key]);

	return (
		<span
			ref={ref}
			title={candidates[0]}
			className={cn("block min-w-0 truncate", className)}
		>
			{candidates[Math.min(index, candidates.length - 1)]}
		</span>
	);
}

/**
 * Shorter and shorter versions of a name, dropping words from the end: "Max Wiseman", "Max".
 * Never cuts a word in half.
 */
export function wordPrefixes(name: string) {
	const words = name.trim().split(/\s+/);
	return words.map((_, i) => words.slice(0, words.length - i).join(" "));
}
