import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../server/db";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

vi.mock("../server/db", () => ({ getDb: vi.fn() }));

function createCaller(role: "staff" | "user") {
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

  it("does not issue morning reminders to customer accounts", async () => {
    const result =
      await createCaller("user").marketplace.checkMorningReminder();

    expect(result).toEqual({ sent: false });
    expect(getDb).not.toHaveBeenCalled();
  });
});
