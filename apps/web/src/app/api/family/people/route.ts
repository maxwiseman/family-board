import { api, familyBoard } from "@/lib/family-board";

// Everyone who can be @mentioned, for the composer's suggestions.
export const GET = api(async (_, member) => familyBoard(member).people());
