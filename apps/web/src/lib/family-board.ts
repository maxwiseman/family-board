import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

import {
  board,
  type MessageView,
  type ThreadsPage,
  type ThreadView,
  type ChannelsPage,
  type EventsPage,
} from "@vercel/board";
import { postgres } from "@vercel/board/backend-postgres";
import { vercelBlob } from "@vercel/board/backend-postgres/blob-vercel";
import { vercelQueues } from "@vercel/board/backend-postgres/scheduler-vercel";
import { z } from "zod";

import { ENV } from "@/env.server";
import { auth } from "@/services";

export type FamilyMember = { id: string; name: string; email: string };
type Identity = { member: FamilyMember; agent: boolean };
const identity = new AsyncLocalStorage<Identity>();
const base = new URL("/api/board", ENV.BETTER_AUTH_URL).toString();
export const scheduler = vercelQueues({ topic: "family-board" });

export const boardServer = board({
  basePath: "/api/board",
  url: base,
  backend: postgres({
    connectionString: ENV.DATABASE_URL,
    max: 3,
    autoMigrate: true,
    blob: vercelBlob(),
    ...(process.env.VERCEL ? { scheduler } : {}),
  }),
  authenticate: async () => {
    const caller = identity.getStore();
    if (!caller) return null;
    return {
      id: "family:member:" + caller.member.id,
      kind: "person" as const,
      handle:
        caller.member.name
          .trim()
          .replace(/[^a-zA-Z0-9-]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 64) || "Family-member",
    };
  },
});

const channelSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/);
const textSchema = z.string().trim().min(1).max(10000);
const idSchema = z.string().min(1).max(200);

export class BoardRequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// Only server-authenticated callers reach this dispatcher; no caller-supplied identity is accepted.
async function call<T>(caller: Identity, path: string, body?: object): Promise<T> {
  const headers = new Headers({ accept: "application/json" });
  if (body) headers.set("content-type", "application/json");
  // Each signed-in family member's agent is a separate actor under their own identity.
  if (caller.agent) headers.set("x-board-profile", "dot");
  headers.set("x-board-can", "*=read,post");
  const request = new Request(base + path, {
    method: body ? "POST" : "GET",
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const response = await identity.run(caller, () => boardServer.fetch(request));
  const data = await response.json();
  if (!response.ok) {
    throw new BoardRequestError(
      response.status,
      typeof data?.message === "string"
        ? data.message
        : "The board could not complete this request.",
    );
  }
  return data as T;
}

function message(m: MessageView) {
  const author = m.author
    ? m.author.via
      ? m.author.handle
      : m.author.name || m.author.handle
    : "Unknown";
  return {
    id: m.id,
    channel: m.channel,
    author,
    text: m.deleted ? "[Deleted message]" : m.text,
    createdAt: m.createdAt,
  };
}
export const familyBoard = (member: FamilyMember, agent = false) => {
  const caller = { member, agent };
  return {
    async channels() {
      const data = await call<ChannelsPage>(caller, "/channels?limit=500");
      return { channels: data.channels.map(({ path }) => ({ path })) };
    },
    async threads(channel: string) {
      const data = await call<ThreadsPage>(
        caller,
        "/threads?channel=" + encodeURIComponent(channelSchema.parse(channel)) + "&limit=100",
      );
      return {
        threads: data.threads.map((t) => ({ ...message(t.message), replyCount: t.replies })),
      };
    },
    async thread(id: string) {
      const data = await call<ThreadView>(
        caller,
        "/messages/" + encodeURIComponent(idSchema.parse(id)) + "?limit=100",
      );
      return { message: message(data.message), replies: data.replies.map(message) };
    },
    async post(channel: string, text: string) {
      const data = await call<{ message: MessageView }>(caller, "/messages", {
        channel: channelSchema.parse(channel),
        text: textSchema.parse(text),
      });
      return { id: data.message.id };
    },
    async reply(id: string, text: string) {
      const data = await call<{ message: MessageView }>(caller, "/messages", {
        re: idSchema.parse(id),
        text: textSchema.parse(text),
      });
      return { id: data.message.id };
    },
    async changes(channel: string, after?: string) {
      const params = new URLSearchParams({ channel: channelSchema.parse(channel), wait: "0" });
      if (after) params.set("after", idSchema.parse(after));
      return call<EventsPage>(caller, "/events?" + params.toString());
    },
  };
};

export function api(handler: (request: Request, member: FamilyMember) => Promise<unknown>) {
  return async (request: Request): Promise<Response> => {
    try {
      if (
        request.method !== "GET" &&
        request.headers.get("origin") !== new URL(ENV.BETTER_AUTH_URL).origin
      ) {
        return Response.json({ error: "Invalid origin" }, { status: 403 });
      }
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session) return Response.json({ error: "Sign in required" }, { status: 401 });
      return Response.json(await handler(request, session.user), {
        headers: { "cache-control": "no-store" },
      });
    } catch (e) {
      if (e instanceof BoardRequestError)
        return Response.json({ error: e.message }, { status: e.status });
      if (e instanceof z.ZodError || e instanceof SyntaxError)
        return Response.json({ error: "Invalid request" }, { status: 400 });
      console.error("Family board request failed", e instanceof Error ? e.name : "Unknown");
      return Response.json({ error: "Unable to reach the family board." }, { status: 500 });
    }
  };
}
