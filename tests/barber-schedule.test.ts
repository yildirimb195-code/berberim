import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../server/db";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import {
  barberBlockedSlots,
  barbers,
  shops,
  shopHours,
} from "../drizzle/schema";

vi.mock("../server/db", () => ({ getDb: vi.fn() }));

function createCaller(role: "staff" | "user" | "barber") {
  const ctx = {
    user: { id: 21, role },
    req: { protocol: "https", headers: {} },
    res: { cookie: vi.fn() },
  } as unknown as TrpcContext;
  return appRouter.createCaller(ctx);
}

describe("barber schedule access", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not allow an unlinked staff account to access blocked slots", async () => {
    vi.mocked(getDb).mockResolvedValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [],
          }),
        }),
      }),
    } as never);

    await expect(
      createCaller("staff").marketplace.getBarberBlockedSlots({
        date: "2026-03-20",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("allows a shop owner to access and toggle a barber's blocked slots", async () => {
    const barber = {
      id: 8,
      shopId: 3,
      userId: null,
      active: true,
    };
    const shop = { ownerId: 21 };
    const hours = {
      opensAt: "09:00",
      closesAt: "18:00",
      slotMinutes: 30,
    };
    const blockedSlots: { id: number; time: string; reason: string }[] = [];

    vi.mocked(getDb).mockResolvedValue({
      select: () => ({
        from: (table: unknown) => ({
          where: () => ({
            limit: async () => {
              if (table === barbers) return [barber];
              if (table === shops) return [shop];
              if (table === shopHours) return [hours];
              return [];
            },
            then: (resolve: (value: unknown[]) => unknown) =>
              Promise.resolve(
                table === barberBlockedSlots ? blockedSlots : [],
              ).then(resolve),
          }),
        }),
      }),
      insert: () => ({
        values: async () => [],
      }),
    } as never);

    const caller = createCaller("user");
    await expect(
      caller.marketplace.getBarberBlockedSlots({
        date: "2026-03-20",
        barberId: barber.id,
      }),
    ).resolves.toEqual([]);
    await expect(
      caller.marketplace.toggleBarberSlot({
        date: "2026-03-20",
        time: "09:00",
        barberId: barber.id,
      }),
    ).resolves.toEqual({ closed: true });
  });

  it("does not issue morning reminders to customer accounts", async () => {
    const result =
      await createCaller("user").marketplace.checkMorningReminder();

    expect(result).toEqual({ sent: false });
    expect(getDb).not.toHaveBeenCalled();
  });
});
