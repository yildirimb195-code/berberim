import {
  boolean,
  bigint,
  date,
  double,
  int,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 326 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 32 }),
  phoneVerified: boolean("phoneVerified").default(false).notNull(),
  emailVerified: boolean("emailVerified").default(false).notNull(),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "barber", "staff", "admin"])
    .default("user")
    .notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});
export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

export const phoneVerifications = mysqlTable("phone_verifications", {
  phone: varchar("phone", { length: 32 }).primaryKey(),
  name: varchar("name", { length: 160 }).notNull(),
  originalPhone: varchar("originalPhone", { length: 32 }).notNull(),
  role: mysqlEnum("role", ["user", "barber", "staff"]).notNull(),
  userId: int("userId"),
  codeHash: varchar("codeHash", { length: 64 }).notNull(),
  createdAt: bigint("createdAt", { mode: "number", unsigned: true }).notNull(),
  expiresAt: bigint("expiresAt", { mode: "number", unsigned: true }).notNull(),
  attempts: int("attempts", { unsigned: true }).default(0).notNull(),
});

export const emailVerifications = mysqlTable("email_verifications", {
  email: varchar("email", { length: 320 }).primaryKey(),
  name: varchar("name", { length: 160 }).notNull(),
  phone: varchar("phone", { length: 32 }).notNull(),
  role: mysqlEnum("role", ["user", "barber", "staff"]).notNull(),
  codeHash: varchar("codeHash", { length: 64 }).notNull(),
  createdAt: bigint("createdAt", { mode: "number", unsigned: true }).notNull(),
  expiresAt: bigint("expiresAt", { mode: "number", unsigned: true }).notNull(),
  attempts: int("attempts", { unsigned: true }).default(0).notNull(),
});

export const shops = mysqlTable("shops", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 160 }).notNull(),
  description: text("description"),
  address: text("address").notNull(),
  latitude: double("latitude").notNull(),
  longitude: double("longitude").notNull(),
  phone: varchar("phone", { length: 32 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const barbers = mysqlTable(
  "barbers",
  {
    id: int("id").autoincrement().primaryKey(),
    shopId: int("shopId")
      .notNull()
      .references(() => shops.id, { onDelete: "cascade" }),
    userId: int("userId").references(() => users.id, { onDelete: "set null" }),
    name: varchar("name", { length: 160 }).notNull(),
    title: varchar("title", { length: 120 }),
    phone: varchar("phone", { length: 32 }),
    active: boolean("active").default(true).notNull(),
  },
  (table) => ({
    userIdUnique: uniqueIndex("barbers_userId_unique").on(table.userId),
  }),
);

export const barberBlockedSlots = mysqlTable(
  "barber_blocked_slots",
  {
    id: int("id").autoincrement().primaryKey(),
    barberId: int("barberId")
      .notNull()
      .references(() => barbers.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    time: varchar("time", { length: 5 }).notNull(),
    reason: varchar("reason", { length: 120 }).default("Mola").notNull(),
  },
  (table) => ({
    barberDateTimeUnique: uniqueIndex("barber_blocked_slot_unique").on(
      table.barberId,
      table.date,
      table.time,
    ),
  }),
);

export const services = mysqlTable("services", {
  id: int("id").autoincrement().primaryKey(),
  shopId: int("shopId")
    .notNull()
    .references(() => shops.id, { onDelete: "cascade" }),
  audience: mysqlEnum("audience", ["men", "women"]).notNull(),
  category: mysqlEnum("category", ["hair", "beard", "care"]).notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  description: text("description"),
  priceKurus: int("priceKurus").notNull(),
  durationMinutes: int("durationMinutes").notNull(),
  active: boolean("active").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const shopHours = mysqlTable("shop_hours", {
  id: int("id").autoincrement().primaryKey(),
  shopId: int("shopId")
    .notNull()
    .references(() => shops.id, { onDelete: "cascade" }),
  weekday: int("weekday").notNull(),
  opensAt: varchar("opensAt", { length: 5 }).notNull(),
  closesAt: varchar("closesAt", { length: 5 }).notNull(),
  slotMinutes: int("slotMinutes").default(30).notNull(),
});

export const appointments = mysqlTable("appointments", {
  id: int("id").autoincrement().primaryKey(),
  shopId: int("shopId")
    .notNull()
    .references(() => shops.id, { onDelete: "cascade" }),
  customerId: int("customerId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  serviceId: int("serviceId").references(() => services.id, {
    onDelete: "set null",
  }),
  barberId: int("barberId").references(() => barbers.id, {
    onDelete: "set null",
  }),
  barberName: varchar("barberName", { length: 160 }),
  serviceName: varchar("serviceName", { length: 160 }).notNull(),
  startsAt: timestamp("startsAt").notNull(),
  durationMinutes: int("durationMinutes").notNull(),
  priceKurus: int("priceKurus").notNull(),
  status: mysqlEnum("status", [
    "requested",
    "accepted",
    "rejected",
    "cancelled",
    "completed",
  ])
    .default("requested")
    .notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const messages = mysqlTable("messages", {
  id: int("id").autoincrement().primaryKey(),
  appointmentId: int("appointmentId")
    .notNull()
    .references(() => appointments.id, { onDelete: "cascade" }),
  senderId: int("senderId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  body: text("body").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const notifications = mysqlTable("notifications", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 160 }).notNull(),
  body: text("body").notNull(),
  appointmentId: int("appointmentId").references(() => appointments.id, {
    onDelete: "cascade",
  }),
  readAt: timestamp("readAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const pushTokens = mysqlTable("push_tokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  token: varchar("token", { length: 512 }).notNull().unique(),
  platform: mysqlEnum("platform", ["ios", "android"]).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});
