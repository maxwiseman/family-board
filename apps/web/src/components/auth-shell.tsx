import { House } from "lucide-react";
import Link from "next/link";

/** Centered single-card layout shared by the login and consent pages. */
export default function AuthShell({ children }: { children: React.ReactNode }) {
	return (
		<main className="bg-muted flex min-h-svh flex-col items-center justify-center gap-6 p-6">
			<Link href="/" className="flex items-center gap-2 font-medium">
				<span className="bg-primary text-primary-foreground flex size-6 items-center justify-center rounded-md">
					<House className="size-3.5" />
				</span>
				Family Board
			</Link>
			<div className="flex w-full max-w-sm flex-col gap-6">{children}</div>
		</main>
	);
}
