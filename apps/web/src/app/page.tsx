import { buttonVariants } from "@family-board/ui/components/button";
import { House } from "lucide-react";
import Link from "next/link";

export default function Home() {
	return (
		<main className="flex min-h-svh flex-col items-center justify-center gap-6 p-6 text-center">
			<div className="bg-primary text-primary-foreground flex size-12 items-center justify-center rounded-xl">
				<House className="size-6" />
			</div>
			<div className="flex max-w-md flex-col gap-2">
				<h1 className="text-3xl font-semibold tracking-tight">Family Board</h1>
				<p className="text-muted-foreground">
					A private place for family conversations, plans, and the assistants
					that help with them.
				</p>
			</div>
			<div className="flex gap-2">
				<Link href="/dashboard" className={buttonVariants()}>
					Open the board
				</Link>
				<Link href="/login" className={buttonVariants({ variant: "outline" })}>
					Sign in
				</Link>
			</div>
		</main>
	);
}
