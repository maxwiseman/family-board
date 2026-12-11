import { auth } from "@/services";
export const GET = (request: Request) => auth.handler(request);
export const HEAD = GET;
