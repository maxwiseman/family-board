import { createAuth } from "@family-board/auth";
import { createDb } from "@family-board/db";

import { ENV } from "./env.server";

export const db = createDb(ENV);
export const auth = createAuth(ENV, db);
