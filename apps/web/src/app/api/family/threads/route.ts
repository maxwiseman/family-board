import { z } from "zod";

import { api, familyBoard } from "@/lib/family-board";
export const GET = api(async (req, member) =>
  familyBoard(member).threads(new URL(req.url).searchParams.get("channel") || "general"),
);
export const POST = api(async (req, member) => {
  const { channel, text } = z
    .object({ channel: z.string(), text: z.string() })
    .parse(await req.json());
  return familyBoard(member).post(channel, text);
});
