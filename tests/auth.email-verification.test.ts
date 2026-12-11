import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emailVerifications, users } from "../drizzle/schema";
import { getDb } from "../server/db";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

vi.mock("../server/db", () => ({ getDb: vi.fn() }));

function createEmailVerificationDb() {
  const challenges = new Map<string, Record<string, unknown>>();
  const userRows = new Map<number, Record<string, unknown>>();
  let nextUserId = 1;

  const select = () => {
    let selectedTable: unknown;
    const builder = {
      from(table: unknown) {
        selectedTable = table;
        return builder;
      },
      where() {
        return builder;
      },
      limit() {
        return builder;
      },
      for() {
        return builder;
      },
      then(
        onfulfilled?: (rows: Record<string, unknown>[]) => unknown,
        onrejected?: (reason: unknown) => unknown,
      ) {
        const rows =
          selectedTable === emailVerifications
            ? [...challenges.values()]
            : selectedTable === users
              ? [...userRows.values()]
              : [];
        return Promise.resolve(rows).then(onfulfilled, onrejected);
      },
    };
    return builder;
  };

  const insert = (table: unknown) => ({
    values(values: Record<string, unknown>) {
      const save = (overrides: Record<string, unknown> = {}) => {
        const record = { ...values, ...overrides };
        if (table === emailVerifications) {
          challenges.set(String(record.email), record);
        } else if (table === users) {
          const id = nextUserId++;
          userRows.set(id, {
            id,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...record,
          });
        }
      };
      return {
        onDuplicateKeyUpdate({ set }: { set: Record<string, unknown> }) {
          save(set);
          return Promise.resolve();
        },
        then(
          onfulfilled?: (value: void) => unknown,
          onrejected?: (reason: unknown) => unknown,
        ) {
          return Promise.resolve(save()).then(onfulfilled, onrejected);
        },
      };
    },
  });

  const update = (table: unknown) => ({
    set(values: Record<string, unknown>) {
      return {
        where() {
          if (table === emailVerifications) {
            for (const [key, record] of challenges) {
              challenges.set(key, { ...record, ...values });
            }
          } else if (table === users) {
            for (const [key, record] of userRows) {
              userRows.set(key, { ...record, ...values });
            }
          }
          return Promise.resolve();
        },
      };
    },
  });

  const deleteRows = (transactional: boolean) => (table: unknown) => ({
    where() {
      if (transactional && table === emailVerifications) challenges.clear();
      return Promise.resolve();
    },
  });

  const db = {
    execute: vi.fn().mockResolvedValue(undefined),
    select,
    insert,
    update,
    delete: deleteRows(false),
    async transaction<T>(callback: (tx: unknown) => Promise<T>) {
      return callback({ ...db, delete: deleteRows(true) });
    },
  };

  return { db, challenges, userRows };
}

function createCaller() {
  const ctx = {
    user: null,
    req: { protocol: "https", headers: {} },
    res: { cookie: vi.fn() },
  } as unknown as TrpcContext;
  return appRouter.createCaller(ctx);
}

beforeEach(() => {
  vi.stubEnv("JWT_SECRET", "email-verification-test-secret");
  vi.stubEnv("RESEND_API_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(getDb).mockReset();
});

describe("auth email verification", () => {
  it("stores a hashed six-digit code and activates the account after verification", async () => {
    const { db, challenges, userRows } = createEmailVerificationDb();
    vi.mocked(getDb).mockResolvedValue(db as never);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    const challenge = await createCaller().auth.requestEmailVerification({
      name: "Test User",
      email: "Test.User@example.com",
      phone: "05550000001",
      role: "staff",
    });

    expect(challenge.email).toBe("test.user@example.com");
    expect(challenge.deliveryMode).toBe("test");
    expect(challenge).not.toHaveProperty("code");
    expect(challenges.get(challenge.email)?.phone).toBe("+905550000001");
    expect(challenges.get(challenge.email)?.codeHash).toMatch(/^[\da-f]{64}$/);
    expect(challenges.get(challenge.email)?.expiresAt).toBeGreaterThan(
      Date.now(),
    );
    expect(
      Number(challenges.get(challenge.email)?.expiresAt) -
        Number(challenges.get(challenge.email)?.createdAt),
    ).toBe(10 * 60 * 1000);
    const code = String(log.mock.calls[0]?.[0]).match(/\b\d{6}$/)?.[0];
    expect(code).toMatch(/^\d{6}$/);

    const result = await createCaller().auth.verifyEmailCode({
      email: challenge.email,
      code: code!,
    });

    expect(result.user.emailVerified).toBe(true);
    expect(result.user.phone).toBe("+905550000001");
    expect(result.user.role).toBe("staff");
    expect(userRows.size).toBe(1);
    expect(challenges.size).toBe(0);
  });

  it("rejects an incorrect code without creating an account", async () => {
    const { db, challenges, userRows } = createEmailVerificationDb();
    vi.mocked(getDb).mockResolvedValue(db as never);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const challenge = await createCaller().auth.requestEmailVerification({
      name: "Test User",
      email: "test@example.com",
      phone: "05550000002",
      role: "user",
    });
    const code = String(log.mock.calls[0]?.[0]).match(/\b\d{6}$/)?.[0];
    const wrongCode = code === "000000" ? "000001" : "000000";

    await expect(
      createCaller().auth.verifyEmailCode({
        email: challenge.email,
        code: wrongCode,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(challenges.get(challenge.email)?.attempts).toBe(1);
    expect(userRows.size).toBe(0);
  });

  it("sends through Resend when an API key is configured", async () => {
    const { db } = createEmailVerificationDb();
    vi.mocked(getDb).mockResolvedValue(db as never);
    vi.stubEnv("RESEND_API_KEY", "test-api-key");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue({ ok: true, status: 200 } as Response);
    vi.stubGlobal("fetch", fetchMock);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await createCaller().auth.requestEmailVerification({
      name: "Test User",
      email: "test@example.com",
      phone: "05550000003",
      role: "user",
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.resend.com/emails");
    expect(
      JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string),
    ).toMatchObject({
      from: "Kuaförüm <onboarding@resend.dev>",
      to: ["test@example.com"],
      subject: expect.stringMatching(/^Kuaförüm Doğrulama Kodunuz: \d{6}$/),
    });
    expect(log).not.toHaveBeenCalled();
  });

  it("falls back to a logged test code when Resend blocks a test recipient", async () => {
    const { db, challenges } = createEmailVerificationDb();
    vi.mocked(getDb).mockResolvedValue(db as never);
    vi.stubEnv("RESEND_API_KEY", "test-api-key");
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          message:
            "You can only send testing emails to your own email address.",
        }),
        { status: 403 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    const challenge = await createCaller().auth.requestEmailVerification({
      name: "Test User",
      email: "other@example.com",
      phone: "05550000004",
      role: "user",
    });

    expect(challenge.deliveryMode).toBe("test");
    expect(challenges.has(challenge.email)).toBe(true);
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(
        /^\[Email verification\] Development OTP for other@example\.com: \d{6}$/,
      ),
    );
  });

  it("blocks unverified users from opening a salon", async () => {
    vi.mocked(getDb).mockResolvedValue({
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ phoneVerified: false, emailVerified: false }],
          }),
        }),
      }),
    } as never);

    await expect(
      appRouter
        .createCaller({
          user: { id: 1 } as TrpcContext["user"],
          req: { protocol: "https", headers: {} } as TrpcContext["req"],
          res: { cookie: vi.fn() } as unknown as TrpcContext["res"],
        })
        .marketplace.createShop({
          name: "Test Salon",
          address: "Test address, Istanbul",
          phone: "05551234567",
          latitude: 41,
          longitude: 29,
        }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
