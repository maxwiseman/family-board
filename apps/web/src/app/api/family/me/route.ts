import { api } from "@/lib/family-board";
export const GET = api(async (_, user) => ({ name: user.name, email: user.email }));
