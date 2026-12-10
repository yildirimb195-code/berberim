import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { sdk } from "./sdk";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
};

export async function createContext(
  opts: CreateExpressContextOptions,
): Promise<TrpcContext> {
  let user: User | null = null;

  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch (error) {
    // Authentication is optional for public procedures.
    user = null;
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
  };
}

export async function createFetchContext(
  request: globalThis.Request,
): Promise<TrpcContext> {
  const url = new URL(request.url);
  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    headers[key] = value;
  });

  const req = {
    headers,
    protocol: url.protocol.slice(0, -1),
    hostname: url.hostname,
  } as unknown as CreateExpressContextOptions["req"];
  const res = {
    clearCookie: () => undefined,
  } as unknown as CreateExpressContextOptions["res"];

  return createContext({ req, res } as CreateExpressContextOptions);
}
