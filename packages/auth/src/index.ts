import { timingSafeEqual, createHash } from "node:crypto";

import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { mcp } from "@better-auth/mcp";
import type { Database } from "@family-board/db";
import * as schema from "@family-board/db/schema/auth";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { bearer, jwt } from "better-auth/plugins";

export type AuthConfig = {
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  FAMILY_INVITE_CODE: string;
};
const hash = (s: string) => createHash("sha256").update(s).digest();
const PROFILE_IMAGE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_PROFILE_IMAGE_LENGTH = 270_000; // ~200 KB of image as base64

/**
 * Origins allowed to call auth and the family API. In development this also
 * accepts the usual local dev ports, so the app works on localhost:3000 even
 * when BETTER_AUTH_URL points at another port.
 */
export function allowedOrigins(baseUrl: string) {
  const origins = [new URL(baseUrl).origin];
  if (process.env.NODE_ENV !== "production") {
    for (const host of ["localhost", "127.0.0.1"]) {
      for (const port of [3000, 3001]) origins.push(`http://${host}:${port}`);
    }
  }
  return Array.from(new Set(origins));
}

export function createAuth(env: AuthConfig, database: Database) {
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  return betterAuth({
    database: drizzleAdapter(database, { provider: "pg", schema }),
    trustedOrigins: allowedOrigins(env.BETTER_AUTH_URL),
    emailAndPassword: { enabled: true, minPasswordLength: 12 },
    secret: env.BETTER_AUTH_SECRET,
    baseURL: origin,
    disabledPaths: ["/token"],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/update-user") {
          // Profile pictures are small data URLs the settings page makes; nothing else is stored.
          const { image, name } = (ctx.body ?? {}) as { image?: unknown; name?: unknown };
          if (
            image !== undefined &&
            image !== null &&
            (typeof image !== "string" ||
              image.length > MAX_PROFILE_IMAGE_LENGTH ||
              !PROFILE_IMAGE.test(image))
          ) {
            throw new APIError("BAD_REQUEST", {
              message: "Profile pictures must be a PNG, JPEG, or WebP image under 200 KB.",
            });
          }
          if (name !== undefined && (typeof name !== "string" || !/^.{2,64}$/u.test(name.trim()))) {
            throw new APIError("BAD_REQUEST", { message: "Names must be 2 to 64 characters." });
          }
        }
        if (ctx.path === "/sign-up/email") {
          const supplied = ctx.headers?.get("x-family-invite") ?? "";
          if (
            !env.FAMILY_INVITE_CODE ||
            !timingSafeEqual(hash(supplied), hash(env.FAMILY_INVITE_CODE))
          ) {
            throw new APIError("FORBIDDEN", {
              message: "A valid family invitation code is required.",
            });
          }
        }
      }),
    },
    rateLimit: { enabled: true, storage: "database" },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      // Native apps (iOS, desktop) sign in for a session token and send it as
      // `Authorization: Bearer`, since they don't keep browser cookies.
      bearer(),
      mcp({
        loginPage: "/login",
        consentPage: "/consent",
        resource: origin + "/api/mcp",
        scopes: ["openid", "profile", "offline_access", "family:board"],
        clientRegistrationDefaultScopes: ["openid", "profile", "offline_access", "family:board"],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        refreshTokenReuseInterval: 0,
        accessTokenExpiresIn: 900,
      }),
      cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
      nextCookies(),
    ],
  });
}

export type Session = ReturnType<typeof createAuth>["$Infer"]["Session"];
