"use client";

import {
	InputGroup,
	InputGroupAddon,
	InputGroupButton,
	InputGroupText,
	InputGroupTextarea,
} from "@family-board/ui/components/input-group";
import { Kbd } from "@family-board/ui/components/kbd";
import { Spinner } from "@family-board/ui/components/spinner";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@family-board/ui/components/tooltip";
import { ArrowUp, Paperclip } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";

import {
	MAX_ATTACHMENTS,
	MAX_UPLOAD_BYTES,
	PendingAttachments,
	type PendingFile,
	uploadFile,
} from "./attachments";
import { settleMentions } from "./board-api";
import { MentionSuggestions, useMentions } from "./mentions";

export function Composer({
	placeholder,
	channel,
	dmParticipants,
	pending,
	error,
	autoFocus = false,
	focusRequest = 0,
	onPost,
}: {
	placeholder: string;
	channel: string;
	dmParticipants?: string[];
	pending: boolean;
	error?: string;
	autoFocus?: boolean;
	focusRequest?: number;
	onPost: (text: string, attachments: string[]) => Promise<boolean>;
}) {
	const [text, setText] = useState("");
	const [files, setFiles] = useState<PendingFile[]>([]);
	const fileInput = useRef<HTMLInputElement>(null);
	const textarea = useRef<HTMLTextAreaElement>(null);
	const mentions = useMentions({ textarea, text, setText, dmParticipants });
	const listId = useId();
	useEffect(() => {
		if (focusRequest) textarea.current?.focus();
	}, [focusRequest]);

	// Release preview object URLs when files leave the composer.
	const previews = useRef(new Set<string>());
	useEffect(() => {
		const current = previews.current;
		return () => {
			for (const url of current) URL.revokeObjectURL(url);
		};
	}, []);

	const uploading = files.some((file) => file.state === "uploading");
	const ready = files.filter((file) => file.state === "done");
	const canSend =
		!pending && !uploading && (text.trim().length > 0 || ready.length > 0);

	function addFiles(list: FileList | File[]) {
		const room = MAX_ATTACHMENTS - files.length;
		const added: PendingFile[] = Array.from(list)
			.slice(0, Math.max(room, 0))
			.map((file) => {
				const preview = file.type.startsWith("image/")
					? URL.createObjectURL(file)
					: undefined;
				if (preview) previews.current.add(preview);
				const tooBig = file.size > MAX_UPLOAD_BYTES;
				return {
					key: crypto.randomUUID(),
					file,
					preview,
					state: tooBig ? "error" : "uploading",
					error: tooBig ? "Over 4 MB" : undefined,
				};
			});
		setFiles((current) => [...current, ...added]);
		for (const item of added) {
			if (item.state !== "uploading") continue;
			uploadFile(item.file, channel).then(
				(attachment) =>
					setFiles((current) =>
						current.map((f) =>
							f.key === item.key ? { ...f, state: "done", attachment } : f,
						),
					),
				(reason: unknown) =>
					setFiles((current) =>
						current.map((f) =>
							f.key === item.key
								? {
										...f,
										state: "error",
										error:
											reason instanceof Error
												? reason.message
												: "Upload failed",
									}
								: f,
						),
					),
			);
		}
	}

	function removeFile(key: string) {
		setFiles((current) => {
			const gone = current.find((file) => file.key === key);
			if (gone?.preview) {
				URL.revokeObjectURL(gone.preview);
				previews.current.delete(gone.preview);
			}
			return current.filter((file) => file.key !== key);
		});
	}

	async function submit(event?: FormEvent) {
		event?.preventDefault();
		if (!canSend) return;
		const ids = ready.flatMap((file) =>
			file.attachment ? [file.attachment.id] : [],
		);
		if (await onPost(settleMentions(text.trim(), mentions.people), ids)) {
			setText("");
			for (const file of files) {
				if (!file.preview) continue;
				URL.revokeObjectURL(file.preview);
				previews.current.delete(file.preview);
			}
			setFiles([]);
		}
	}

	return (
		<form
			onSubmit={submit}
			className="relative flex flex-col gap-1.5 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
		>
			{mentions.open && (
				<MentionSuggestions
					id={listId}
					matches={mentions.matches}
					highlight={mentions.highlight}
					onPick={mentions.pick}
				/>
			)}
			<InputGroup className="board-composer border-border bg-background dark:border-input dark:bg-input/30 rounded-3xl shadow-xs">
				{files.length > 0 && (
					<InputGroupAddon align="block-start" className="p-0">
						<PendingAttachments files={files} onRemove={removeFile} />
					</InputGroupAddon>
				)}
				<InputGroupTextarea
					ref={textarea}
					aria-label={placeholder}
					role="combobox"
					aria-expanded={mentions.open}
					aria-controls={mentions.open ? listId : undefined}
					aria-autocomplete="list"
					aria-activedescendant={
						mentions.open ? `${listId}-${mentions.highlight}` : undefined
					}
					placeholder={placeholder}
					autoFocus={autoFocus}
					rows={1}
					className="max-h-60 min-h-12 px-4 pt-3.5"
					maxLength={10000}
					value={text}
					disabled={pending}
					aria-invalid={!!error}
					onChange={(event) => {
						setText(event.target.value);
						mentions.track(event.target);
					}}
					onSelect={(event) => mentions.track(event.currentTarget)}
					onPaste={(event) => {
						const pasted = Array.from(event.clipboardData.files);
						if (pasted.length > 0) {
							event.preventDefault();
							addFiles(pasted);
						}
					}}
					onKeyDown={(event) => {
						if (mentions.onKeyDown(event)) return;
						if (
							event.key === "Enter" &&
							!event.shiftKey &&
							!event.nativeEvent.isComposing
						) {
							event.preventDefault();
							void submit();
						}
					}}
				/>
				<InputGroupAddon align="block-end">
					<input
						ref={fileInput}
						type="file"
						multiple
						hidden
						onChange={(event) => {
							if (event.target.files) addFiles(event.target.files);
							event.target.value = "";
						}}
					/>
					<Tooltip>
						<TooltipTrigger
							render={
								<InputGroupButton
									size="icon-sm"
									aria-label="Attach files"
									disabled={pending || files.length >= MAX_ATTACHMENTS}
									onClick={() => fileInput.current?.click()}
								/>
							}
						>
							<Paperclip />
						</TooltipTrigger>
						<TooltipContent>Attach files (up to 4 MB each)</TooltipContent>
					</Tooltip>
					<InputGroupText className="text-xs opacity-0 transition-opacity group-focus-within/input-group:opacity-100 max-sm:hidden pointer-coarse:hidden">
						<Kbd>Shift</Kbd>
						<Kbd>Enter</Kbd>
						new line
					</InputGroupText>
					<InputGroupButton
						type="submit"
						variant="default"
						size="icon-sm"
						className="ml-auto"
						disabled={!canSend}
						aria-label="Send"
					>
						{pending ? <Spinner /> : <ArrowUp />}
					</InputGroupButton>
				</InputGroupAddon>
			</InputGroup>
			{error && (
				<p role="alert" className="text-destructive text-sm">
					{error}
				</p>
			)}
		</form>
	);
}
