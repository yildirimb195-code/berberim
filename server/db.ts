import "dotenv/config";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { createPool } from "mysql2";
import { InsertUser, users } from "../drizzle/schema";
import { ENV } from "./_core/env";

let _db: ReturnType<typeof drizzle> | null = null;

// Lazily create the drizzle instance so local tooling can run without a DB.
export async function getDb() {
  const databaseUrl = process.env.DATABASE_URL || ENV.databaseUrl;
  if (!_db && databaseUrl) {
    try {
      const pool = createPool({
        uri: databaseUrl,
        ssl: { rejectUnauthorized: true },
      });
      _db = drizzle(pool);
    } catch (error) {
      console.error("[Database] Failed to initialize connection pool", error);
      throw error;
    }
  }
  return _db;
}

export async function ensureBarberPhoneColumn() {
  const db = await getDb();
  if (!db) return;

  try {
    await db.execute(
      sql`ALTER TABLE \`barbers\` ADD COLUMN \`phone\` varchar(32)`,
    );
  } catch (error) {
    const isDuplicateColumn =
      typeof error === "object" &&
      error !== null &&
      (("code" in error && error.code === "ER_DUP_FIELDNAME") ||
        ("errno" in error && error.errno === 1060));
    if (!isDuplicateColumn) throw error;
  }
}

export async function ensureEmailVerifiedColumn() {
  const db = await getDb();
  if (!db) return;

  try {
    await db.execute(
      sql`ALTER TABLE \`users\` ADD COLUMN \`emailVerified\` boolean NOT NULL DEFAULT false`,
    );
  } catch (error) {
    const isDuplicateColumn =
      typeof error === "object" &&
      error !== null &&
      (("code" in error && error.code === "ER_DUP_FIELDNAME") ||
        ("errno" in error && error.errno === 1060));
    if (!isDuplicateColumn) throw error;
  }
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user: database not available");
    return;
  }

  try {
    const values: InsertUser = {
      openId: user.openId,
    };
    const updateSet: Record<string, unknown> = {};

    const textFields = ["name", "email", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];

    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };

    textFields.forEach(assignNullable);

    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    } else if (user.openId === ENV.ownerOpenId) {
      values.role = "admin";
      updateSet.role = "admin";
    }

    if (!values.lastSignedIn) {
      values.lastSignedIn = new Date();
    }

    if (Object.keys(updateSet).length === 0) {
      updateSet.lastSignedIn = new Date();
    }

    await db.insert(users).values(values).onDuplicateKeyUpdate({
      set: updateSet,
    });
  } catch (error) {
    console.error("[Database] Failed to upsert user");
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db
    .select()
    .from(users)
    .where(eq(users.openId, openId))
    .limit(1);

  return result.length > 0 ? result[0] : undefined;
}

// TODO: add feature queries here as your schema grows.
