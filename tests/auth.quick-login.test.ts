import { afterEach, describe, expect, it, vi } from "vitest";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("auth.quickLogin", () => {
  it("rejects unverified login in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const ctx = {
      user: null,
      req: { protocol: "https", headers: {} },
      res: { cookie: vi.fn() },
    } as unknown as TrpcContext;
    const caller = appRouter.createCaller(ctx);

    await expect(
      caller.auth.quickLogin({
        name: "Test User",
        email: "test@example.com",
        phone: "0500 000 00 00",
        role: "user",
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("rejects phone numbers shorter than 10 characters", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const ctx = {
      user: null,
      req: { protocol: "https", headers: {} },
      res: { cookie: vi.fn() },
    } as unknown as TrpcContext;
    const caller = appRouter.createCaller(ctx);

    await expect(
      caller.auth.quickLogin({
        name: "Test User",
        email: "test@example.com",
        phone: "050000000",
        role: "user",
      }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });
});
