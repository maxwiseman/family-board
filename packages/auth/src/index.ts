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
import { jwt } from "better-auth/plugins";

export type AuthConfig = {
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  FAMILY_INVITE_CODE: string;
};
const hash = (s: string) => createHash("sha256").update(s).digest();

export function createAuth(env: AuthConfig, database: Database) {
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  return betterAuth({
    database: drizzleAdapter(database, { provider: "pg", schema }),
    trustedOrigins: [origin],
    emailAndPassword: { enabled: true, minPasswordLength: 12 },
    secret: env.BETTER_AUTH_SECRET,
    baseURL: origin,
    disabledPaths: ["/token"],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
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
