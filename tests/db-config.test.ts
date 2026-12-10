import { afterEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../server/_core/env";
import { getDb } from "../server/db";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("server environment and MySQL pool", () => {
  it("reads database and JWT secrets from process.env at access time", () => {
    vi.stubEnv("DATABASE_URL", "mysql://db-user:db-pass@localhost:3306/test");
    vi.stubEnv("MANUS_JWT_SECRET", "legacy-secret");
    vi.stubEnv("JWT_SECRET", "runtime-jwt-secret");

    expect(ENV.databaseUrl).toBe("mysql://db-user:db-pass@localhost:3306/test");
    expect(ENV.cookieSecret).toBe("runtime-jwt-secret");

    vi.stubEnv("JWT_SECRET", "rotated-runtime-secret");
    expect(ENV.cookieSecret).toBe("rotated-runtime-secret");
  });

  it("creates a pool from the runtime database URL", async () => {
    vi.stubEnv("DATABASE_URL", "mysql://db-user:db-pass@localhost:3306/test");

    const db = await getDb();
    expect(db).not.toBeNull();
    if (!db) throw new Error("Database pool was not created");

    await new Promise<void>((resolve, reject) => {
      db.$client.end((error) => (error ? reject(error) : resolve()));
    });
  });
});
