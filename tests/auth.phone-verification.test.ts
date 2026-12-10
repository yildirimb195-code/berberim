import { describe, expect, it, vi } from "vitest";
import { getDb } from "../server/db";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

vi.mock("../server/db", () => ({ getDb: vi.fn() }));

function createCaller() {
  const ctx = {
    user: null,
    req: { protocol: "https", headers: {} },
    res: { cookie: vi.fn() },
  } as unknown as TrpcContext;
  return appRouter.createCaller(ctx);
}

function createUnverifiedCaller() {
  const ctx = {
    user: { id: 1 },
    req: { protocol: "https", headers: {} },
    res: { cookie: vi.fn() },
  } as unknown as TrpcContext;
  return appRouter.createCaller(ctx);
}

describe("auth phone verification", () => {
  it("blocks unverified users from opening a salon", async () => {
    vi.mocked(getDb).mockResolvedValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ phoneVerified: false }],
          }),
        }),
      }),
    } as never);

    await expect(
      createUnverifiedCaller().marketplace.createShop({
        name: "Test Salon",
        address: "Test address, Istanbul",
        phone: "05551234567",
        latitude: 41,
        longitude: 29,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("blocks unverified users from requesting an appointment", async () => {
    vi.mocked(getDb).mockResolvedValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ phoneVerified: false }],
          }),
        }),
      }),
    } as never);

    await expect(
      createUnverifiedCaller().marketplace.createAppointment({
        shopId: 1,
        customService: "Saç kesimi",
        startsAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("creates a six-digit challenge for staff and normalizes a Turkish phone", async () => {
    const caller = createCaller();
    const localPhone = "05550000001";

    const challenge = await caller.auth.requestPhoneVerification({
      name: "Test User",
      phone: localPhone,
      role: "staff",
    });

    expect(challenge.phone).toBe(`+90${localPhone.slice(1)}`);
    expect(challenge.code).toMatch(/^\d{6}$/);
    expect(challenge.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("rejects a wrong code without activating an account", async () => {
    const caller = createCaller();
    const localPhone = "05550000002";
    const challenge = await caller.auth.requestPhoneVerification({
      name: "Test User",
      phone: localPhone,
      role: "user",
    });
    const wrongCode = challenge.code === "000000" ? "000001" : "000000";

    await expect(
      caller.auth.verifyPhoneCode({
        phone: challenge.phone,
        code: wrongCode,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
