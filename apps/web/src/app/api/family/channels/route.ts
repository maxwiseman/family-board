import { api, familyBoard } from "@/lib/family-board";
export const GET = api(async (_, member) => familyBoard(member).channels());
