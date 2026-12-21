"use client";

import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@family-board/ui/components/tooltip";
import { cn } from "@family-board/ui/lib/utils";
import type { ComponentProps, CSSProperties } from "react";
import remarkBreaks from "remark-breaks";
import { type Components, defaultRemarkPlugins, Streamdown } from "streamdown";

import { agentLabel, type Message } from "./board-api";

type Mentions = NonNullable<Message["mentions"]>;

const MENTION = /@\[([^\]\s]+)\]/g;

// Chat-style line breaks: a single newline is a line break, as people expect when typing.
const remarkPlugins = [...Object.values(defaultRemarkPlugins), remarkBreaks];
const MENTION_HREF = "#mention:";
const SAFE_LINK = /^(https?:|mailto:|tel:|\/(?!\/)|#)/i;

/**
 * The board stores mentions as `@[actor-id]`. Turn each into a link the renderer below shows
 * as a name chip, leaving code (fenced and inline) as written, as the board does.
 */
function linkMentions(text: string) {
	return text
		.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
		.map((part, index) =>
			index % 2 === 1
				? part
				: part.replace(
						MENTION,
						(_, id: string) => `[@](${MENTION_HREF}${encodeURIComponent(id)})`,
					),
		)
		.join("");
}

function mentionLabel(who: Mentions[string]) {
	return who.agent ? (who.displayName ?? agentLabel(who.name)) : who.name;
}

function mentionTitle(who: Mentions[string]) {
	if (!who.agent) return who.name;
	const kind = agentLabel(who.name);
	return `${who.displayName ? `${who.displayName} from ${kind}` : kind}, ${who.owner}'s assistant`;
}

/** A message as one run of plain text, for places too small for markdown (task cards). */
export function messagePlainText(
	text: string,
	mentions: Message["mentions"] = {},
) {
	return text
		.replace(/```[^\n]*\n?([\s\S]*?)(?:```|$)/g, "$1")
		.replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, "$1")
		.replace(/^\s{0,3}(?:#{1,6}|>|[-*+](?: \[[ xX]\])?)\s+/gm, "")
		.replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
		.replace(/(^|[^\w*])([*_])(?=\S)([^*_\n]*\S)\2(?![\w*])/g, "$1$3")
		.replace(/`([^`\n]+)`/g, "$1")
		.replace(MENTION, (token, id: string) => {
			const who = mentions[id];
			return who ? `@${mentionLabel(who)}` : token;
		})
		.trim();
}

/** Chat-sized headings: a message isn't a document, so `# Title` shouldn't be huge. */
function heading(Tag: "h1" | "h2" | "h3" | "h4" | "h5" | "h6") {
	return function Heading({
		className,
		node: _node,
		...props
	}: ComponentProps<typeof Tag> & { node?: unknown }) {
		return (
			<Tag
				className={cn(
					"mt-3 mb-1 font-semibold",
					Tag === "h1" ? "text-lg" : Tag === "h2" ? "text-base" : "text-sm",
					className,
				)}
				{...props}
			/>
		);
	};
}

/**
 * Streamdown frames tables in a padded box with an empty strip above for its copy button.
 * Drop the frame and float the button over the header, shown on hover like other row actions.
 */
const TABLE_CLASSES = [
	"[&_[data-streamdown=table-wrapper]]:relative [&_[data-streamdown=table-wrapper]]:my-2 [&_[data-streamdown=table-wrapper]]:gap-0 [&_[data-streamdown=table-wrapper]]:border-0 [&_[data-streamdown=table-wrapper]]:bg-transparent [&_[data-streamdown=table-wrapper]]:p-0",
	"[&_[data-streamdown=table-wrapper]>div:first-child]:bg-muted [&_[data-streamdown=table-wrapper]>div:first-child]:absolute [&_[data-streamdown=table-wrapper]>div:first-child]:top-1.5 [&_[data-streamdown=table-wrapper]>div:first-child]:right-1.5 [&_[data-streamdown=table-wrapper]>div:first-child]:z-10 [&_[data-streamdown=table-wrapper]>div:first-child]:rounded-md [&_[data-streamdown=table-wrapper]>div:first-child]:opacity-0 [&_[data-streamdown=table-wrapper]>div:first-child]:transition-opacity [&_[data-streamdown=table-wrapper]>div:first-child:focus-within]:opacity-100 [&_[data-streamdown=table-wrapper]:hover>div:first-child]:opacity-100 pointer-coarse:[&_[data-streamdown=table-wrapper]>div:first-child]:opacity-100",
].join(" ");

/** A message's text as markdown (GitHub-flavored), with @mentions as name chips. */
export function MessageMarkdown({
	text,
	mentions = {},
}: {
	text: string;
	mentions?: Message["mentions"];
}) {
	const components: Components = {
		h1: heading("h1"),
		h2: heading("h2"),
		h3: heading("h3"),
		h4: heading("h4"),
		h5: heading("h5"),
		h6: heading("h6"),
		a({ href = "", children, className, node: _node, ...props }) {
			if (href.startsWith(MENTION_HREF)) {
				const who =
					mentions[decodeURIComponent(href.slice(MENTION_HREF.length))];
				// Someone typed a mention-shaped link by hand: show it as plain text.
				if (!who) return <>{children}</>;
				const color = who.agent ? who.agentColor : undefined;
				const label = `@${mentionLabel(who)}`;
				const className = cn(
					"rounded-md px-1 font-medium",
					color ? "agent-mention" : "bg-brand-mention-fill text-brand-ink",
				);
				if (!who.agent) return <span className={className}>{label}</span>;
				return (
					<Tooltip>
						<TooltipTrigger
							type="button"
							className={cn(
								className,
								"focus-visible:outline focus-visible:outline-2",
							)}
							style={
								color
									? ({
											"--mention-hue": color.hue,
											"--mention-chroma": color.chroma,
										} as CSSProperties)
									: undefined
							}
						>
							{label}
						</TooltipTrigger>
						<TooltipContent>{mentionTitle(who)}</TooltipContent>
					</Tooltip>
				);
			}
			// Only ordinary web, mail, and phone links; anything else (javascript:, data:) is text.
			if (!SAFE_LINK.test(href)) return <>{children}</>;
			const external = /^(https?:)?\/\//i.test(href);
			return (
				<a
					href={href}
					className={cn(
						"text-brand-ink font-medium underline underline-offset-2",
						className,
					)}
					{...(external
						? { target: "_blank", rel: "noopener noreferrer nofollow" }
						: {})}
					{...props}
				>
					{children}
				</a>
			);
		},
		img({ src, alt, className, node: _node, ...props }) {
			if (
				typeof src !== "string" ||
				!/^(https:|\/(?!\/)|data:image\/)/i.test(src)
			) {
				return alt ? <span>{alt}</span> : null;
			}
			return (
				// biome-ignore lint/performance/noImgElement: arbitrary user-posted image URLs.
				<img
					src={src}
					alt={alt ?? ""}
					loading="lazy"
					referrerPolicy="no-referrer"
					className={cn("max-h-72 max-w-full rounded-xl", className)}
					{...props}
				/>
			);
		},
	};

	return (
		<Streamdown
			mode="static"
			className={cn(
				TABLE_CLASSES,
				"space-y-2 leading-relaxed break-words whitespace-normal [&_.contains-task-list]:list-none [&_.contains-task-list]:pl-0 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
			)}
			components={components}
			controls={{
				code: { copy: true, download: false },
				table: { copy: true, download: false, fullscreen: false },
				mermaid: false,
			}}
			linkSafety={{ enabled: false }}
			remarkPlugins={remarkPlugins}
		>
			{linkMentions(text)}
		</Streamdown>
	);
}
