"use client";

import {
	Attachment,
	AttachmentAction,
	AttachmentActions,
	AttachmentContent,
	AttachmentDescription,
	AttachmentGroup,
	AttachmentMedia,
	AttachmentTitle,
	AttachmentTrigger,
} from "@family-board/ui/components/attachment";
import { Spinner } from "@family-board/ui/components/spinner";
import { CircleAlert, Download, FileText, X } from "lucide-react";

import type { MessageAttachment } from "./board-api";

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;

const INLINE_IMAGE = /^image\/(png|jpeg|gif|webp|avif)$/;

export function attachmentUrl(id: string) {
	return `/api/family/attachments/${encodeURIComponent(id)}`;
}

export function formatBytes(size: number) {
	if (size < 1024) return `${size} B`;
	if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
	return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** Uploads one file to the board and returns its attachment record. */
export async function uploadFile(
	file: File,
	channel: string,
): Promise<MessageAttachment> {
	if (file.size > MAX_UPLOAD_BYTES) throw new Error("Files can be up to 4 MB.");
	const response = await fetch("/api/family/attachments", {
		method: "POST",
		credentials: "same-origin",
		headers: {
			Accept: "application/json",
			"Content-Type": file.type || "application/octet-stream",
			"X-Filename": encodeURIComponent(file.name),
			"X-Family-Channel": channel,
		},
		body: file,
	});
	const body = await response.json().catch(() => null);
	if (!response.ok) {
		throw new Error(
			typeof body?.error === "string" ? body.error : "Upload failed.",
		);
	}
	return body as MessageAttachment;
}

/** The files on a posted message: images inline, everything else as a download card. */
export function MessageAttachments({
	attachments,
}: {
	attachments: MessageAttachment[];
}) {
	if (attachments.length === 0) return null;
	const images = attachments.filter((a) => INLINE_IMAGE.test(a.type));
	const files = attachments.filter((a) => !INLINE_IMAGE.test(a.type));
	return (
		<div className="flex flex-col gap-2 pt-1">
			{images.length > 0 && (
				<div className="flex flex-wrap gap-2">
					{images.map((image) => (
						<a
							key={image.id}
							href={attachmentUrl(image.id)}
							target="_blank"
							rel="noreferrer"
							className="ring-foreground/10 overflow-hidden rounded-2xl ring-1"
						>
							{/* biome-ignore lint/performance/noImgElement: same-origin, auth-gated file. */}
							<img
								src={attachmentUrl(image.id)}
								alt={image.name}
								loading="lazy"
								className="max-h-72 max-w-full object-contain sm:max-w-sm"
							/>
						</a>
					))}
				</div>
			)}
			{files.length > 0 && (
				<AttachmentGroup>
					{files.map((file) => (
						<Attachment key={file.id}>
							<AttachmentMedia>
								<FileText />
							</AttachmentMedia>
							<AttachmentContent>
								<AttachmentTitle>{file.name}</AttachmentTitle>
								<AttachmentDescription>
									{formatBytes(file.size)}
								</AttachmentDescription>
							</AttachmentContent>
							<AttachmentActions>
								<Download className="text-muted-foreground mr-1 size-4" />
							</AttachmentActions>
							<AttachmentTrigger
								render={
									// biome-ignore lint/a11y/useAnchorContent: labelled via aria-label.
									<a
										href={attachmentUrl(file.id)}
										download={file.name}
										aria-label={`Download ${file.name}`}
									/>
								}
							/>
						</Attachment>
					))}
				</AttachmentGroup>
			)}
		</div>
	);
}

export type PendingFile = {
	key: string;
	file: File;
	preview?: string;
	state: "uploading" | "done" | "error";
	attachment?: MessageAttachment;
	error?: string;
};

/** Files chosen in the composer, uploading or ready to send. */
export function PendingAttachments({
	files,
	onRemove,
}: {
	files: PendingFile[];
	onRemove: (key: string) => void;
}) {
	if (files.length === 0) return null;
	return (
		<AttachmentGroup className="px-3 pt-3">
			{files.map((item) => (
				<Attachment
					key={item.key}
					size="sm"
					state={item.state === "uploading" ? "uploading" : item.state}
				>
					<AttachmentMedia variant={item.preview ? "image" : "icon"}>
						{item.state === "uploading" ? (
							<Spinner />
						) : item.state === "error" ? (
							<CircleAlert />
						) : item.preview ? (
							// biome-ignore lint/performance/noImgElement: local object URL preview.
							<img src={item.preview} alt="" />
						) : (
							<FileText />
						)}
					</AttachmentMedia>
					<AttachmentContent>
						<AttachmentTitle>{item.file.name}</AttachmentTitle>
						<AttachmentDescription>
							{item.error ?? formatBytes(item.file.size)}
						</AttachmentDescription>
					</AttachmentContent>
					<AttachmentActions>
						<AttachmentAction
							aria-label={`Remove ${item.file.name}`}
							onClick={() => onRemove(item.key)}
						>
							<X />
						</AttachmentAction>
					</AttachmentActions>
				</Attachment>
			))}
		</AttachmentGroup>
	);
}
