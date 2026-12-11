import { Button } from "@family-board/ui/components/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@family-board/ui/components/card";
import {
	Field,
	FieldDescription,
	FieldError,
	FieldGroup,
	FieldLabel,
} from "@family-board/ui/components/field";
import { Input } from "@family-board/ui/components/input";
import { Spinner } from "@family-board/ui/components/spinner";
import { useForm } from "@tanstack/react-form";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import z from "zod";

import { authClient } from "@/lib/auth-client";

import Loader from "./loader";

type FieldName = "name" | "email" | "password" | "inviteCode";

const fields: {
	name: FieldName;
	label: string;
	type?: string;
	autoComplete: string;
	description?: string;
}[] = [
	{ name: "name", label: "Name", autoComplete: "name" },
	{ name: "email", label: "Email", type: "email", autoComplete: "email" },
	{
		name: "password",
		label: "Password",
		type: "password",
		autoComplete: "new-password",
		description: "At least 12 characters.",
	},
	{
		name: "inviteCode",
		label: "Invitation code",
		type: "password",
		autoComplete: "off",
		description: "Ask a family member for the private invitation code.",
	},
];

export default function SignUpForm({
	onSwitchToSignIn,
}: {
	onSwitchToSignIn: () => void;
}) {
	const router = useRouter();
	const { isPending } = authClient.useSession();

	const form = useForm({
		defaultValues: {
			email: "",
			password: "",
			name: "",
			inviteCode: "",
		},
		onSubmit: async ({ value }) => {
			await authClient.signUp.email(
				{
					email: value.email,
					password: value.password,
					name: value.name,
				},
				{
					headers: { "x-family-invite": value.inviteCode.trim() },
					onSuccess: () => {
						// The signed authorization query belongs to Better Auth's OAuth client plugin.
						// Leave it intact so the plugin can redirect to consent or the requesting client.
						const params = new URLSearchParams(window.location.search);
						if (!(params.has("sig") && params.has("client_id"))) {
							router.push("/dashboard");
						}
						toast.success("Account created");
					},
					onError: (error) => {
						toast.error(error.error.message || error.error.statusText);
					},
				},
			);
		},
		validators: {
			onSubmit: z.object({
				name: z.string().min(2, "Name must be at least 2 characters"),
				inviteCode: z.string().trim().min(1, "An invitation code is required"),
				email: z.email("Invalid email address"),
				password: z.string().min(12, "Password must be at least 12 characters"),
			}),
		},
	});

	if (isPending) {
		return <Loader />;
	}

	return (
		<Card>
			<CardHeader className="text-center">
				<CardTitle className="text-xl">Join Family Board</CardTitle>
				<CardDescription>
					Create an account with your invitation
				</CardDescription>
			</CardHeader>
			<CardContent>
				<form
					onSubmit={(e) => {
						e.preventDefault();
						e.stopPropagation();
						form.handleSubmit();
					}}
				>
					<FieldGroup>
						{fields.map((config) => (
							<form.Field key={config.name} name={config.name}>
								{(field) => {
									const invalid = field.state.meta.errors.length > 0;
									return (
										<Field data-invalid={invalid || undefined}>
											<FieldLabel htmlFor={field.name}>
												{config.label}
											</FieldLabel>
											<Input
												id={field.name}
												name={field.name}
												type={config.type}
												autoComplete={config.autoComplete}
												required
												aria-invalid={invalid || undefined}
												value={field.state.value}
												onBlur={field.handleBlur}
												onChange={(e) => field.handleChange(e.target.value)}
											/>
											{invalid ? (
												<FieldError errors={field.state.meta.errors} />
											) : (
												config.description && (
													<FieldDescription>
														{config.description}
													</FieldDescription>
												)
											)}
										</Field>
									);
								}}
							</form.Field>
						))}
						<form.Subscribe
							selector={(state) => ({
								canSubmit: state.canSubmit,
								isSubmitting: state.isSubmitting,
							})}
						>
							{({ canSubmit, isSubmitting }) => (
								<Field>
									<Button type="submit" disabled={!canSubmit || isSubmitting}>
										{isSubmitting && <Spinner data-icon="inline-start" />}
										Create account
									</Button>
									<FieldDescription className="text-center">
										Already have an account?{" "}
										<Button
											variant="link"
											className="h-auto p-0"
											onClick={onSwitchToSignIn}
										>
											Sign in
										</Button>
									</FieldDescription>
								</Field>
							)}
						</form.Subscribe>
					</FieldGroup>
				</form>
			</CardContent>
		</Card>
	);
}
