import { and, desc, eq, gte, lt } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  appointments,
  messages,
  notifications,
  pushTokens,
  services,
  shopHours,
  shops,
  users,
} from "../drizzle/schema";
import { getDb } from "./db";
import { getSessionCookieName, getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";

const PUSH_API_URL = ["https://exp.host", "--/api/v2/push/send"].join("/");
const NOMINATIM_API_URL = ["https://openstreetmap.org", "search"].join("/");

async function database() {
  const db = await getDb();
  if (!db)
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Veritabanı şu anda kullanılamıyor.",
    });
  return db;
}

async function ownedShop(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  shopId: number,
  ownerId: number,
) {
  const [shop] = await db
    .select()
    .from(shops)
    .where(and(eq(shops.id, shopId), eq(shops.ownerId, ownerId)))
    .limit(1);
  if (!shop)
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Salon bulunamadı veya bu salonu yönetme yetkiniz yok.",
    });
  return shop;
}

async function notifyUser(
  userId: number,
  title: string,
  body: string,
  appointmentId?: number,
) {
  const db = await database();
  await db
    .insert(notifications)
    .values({ userId, title, body, appointmentId: appointmentId ?? null });
  const tokens = await db
    .select()
    .from(pushTokens)
    .where(eq(pushTokens.userId, userId));
  if (!tokens.length) return;
  try {
    await fetch(PUSH_API_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(
        tokens.map((item) => ({
          to: item.token,
          sound: "default",
          title,
          body,
          data: appointmentId ? { appointmentId } : {},
        })),
      ),
    });
  } catch (error) {
    console.warn(
      "[Push] Delivery request failed",
      error instanceof Error ? error.message : "unknown",
    );
  }
}

function localClock(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  const weekday =
    (
      { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 } as Record<
        string,
        number
      >
    )[value("weekday")] ?? 0;
  return {
    weekday,
    clock: `${value("hour")}:${value("minute")}`,
    minutes: Number(value("hour")) * 60 + Number(value("minute")),
    localDate: `${value("year")}-${value("month")}-${value("day")}`,
  };
}

async function geocodeAddress(address: string) {
  const url = new URL(NOMINATIM_API_URL);
  url.searchParams.set("q", address);
  url.searchParams.set("format", "json");
  url.searchParams.set("limit", "1");
  url.searchParams.set("countrycodes", "tr");

  const response = await fetch(url.toString(), {
    headers: {
      "User-Agent": "BerberimApp/1.0 (iletisim@zozuq.com)",
      "Accept-Language": "tr",
    },
  });

  if (!response.ok) {
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message: "Harita servisine ulaşılamadı; lütfen tekrar deneyin.",
    });
  }

  const results = (await response.json()) as Array<{
    lat?: string;
    lon?: string;
  }>;

  const first = results[0];
  const latitude = first?.lat ? Number(first.lat) : NaN;
  const longitude = first?.lon ? Number(first.lon) : NaN;

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Bu adres haritada bulunamadı. İl, ilçe ve mahalle/cadde bilgisini açıkça yazıp tekrar deneyin.",
    });
  }

  return { latitude, longitude };
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(({ ctx }) => ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(getSessionCookieName(ctx.req), {
        ...cookieOptions,
        maxAge: -1,
      });
      return { success: true } as const;
    }),
  }),

  marketplace: router({
    listShops: publicProcedure.query(async () => {
      const db = await database();
      return db.select().from(shops);
    }),
    shopDetails: publicProcedure
      .input(z.object({ shopId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const db = await database();
        const [shop] = await db
          .select()
          .from(shops)
          .where(eq(shops.id, input.shopId))
          .limit(1);
        if (!shop)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Salon bulunamadı.",
          });
        const catalog = await db
          .select()
          .from(services)
          .where(and(eq(services.shopId, shop.id), eq(services.active, true)));
        const hours = await db
          .select()
          .from(shopHours)
          .where(eq(shopHours.shopId, shop.id));
        return { shop, services: catalog, hours };
      }),
    myShops: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      return db.select().from(shops).where(eq(shops.ownerId, ctx.user.id));
    }),
    createShop: protectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(2).max(160),
          description: z.string().max(4000).optional(),
          address: z.string().trim().min(5).max(2000),
          phone: z.string().max(32).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        const point = await geocodeAddress(input.address);
        await db.insert(shops).values({
          ...input,
          ...point,
          ownerId: ctx.user.id,
          description: input.description ?? null,
          phone: input.phone ?? null,
        });
        await db
          .update(users)
          .set({ role: "barber" })
          .where(eq(users.id, ctx.user.id));
        const [created] = await db
          .select()
          .from(shops)
          .where(eq(shops.ownerId, ctx.user.id))
          .orderBy(desc(shops.id))
          .limit(1);
        return created;
      }),
    updateShop: protectedProcedure
      .input(
        z.object({
          shopId: z.number().int().positive(),
          name: z.string().trim().min(2).max(160),
          description: z.string().max(4000).optional(),
          address: z.string().trim().min(5).max(2000),
          phone: z.string().max(32).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        await ownedShop(db, input.shopId, ctx.user.id);
        const point = await geocodeAddress(input.address);
        const { shopId, ...values } = input;
        await db
          .update(shops)
          .set({
            ...values,
            ...point,
            description: values.description ?? null,
            phone: values.phone ?? null,
          })
          .where(eq(shops.id, shopId));
        return { success: true };
      }),
    saveService: protectedProcedure
      .input(
        z.object({
          shopId: z.number().int().positive(),
          serviceId: z.number().int().positive().optional(),
          audience: z.enum(["men", "women"]),
          category: z.enum(["hair", "beard", "care"]),
          name: z.string().trim().min(2).max(160),
          description: z.string().max(2000).optional(),
          priceKurus: z.number().int().min(0).max(100000000),
          durationMinutes: z.number().int().min(5).max(600),
          active: z.boolean().default(true),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        await ownedShop(db, input.shopId, ctx.user.id);
        const { serviceId, ...values } = input;
        const row = { ...values, description: values.description ?? null };
        if (serviceId) {
          const [existing] = await db
            .select()
            .from(services)
            .where(
              and(
                eq(services.id, serviceId),
                eq(services.shopId, input.shopId),
              ),
            )
            .limit(1);
          if (!existing)
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Hizmet bulunamadı.",
            });
          await db.update(services).set(row).where(eq(services.id, serviceId));
          return { id: serviceId };
        }
        await db.insert(services).values(row);
        return { success: true };
      }),
    deleteService: protectedProcedure
      .input(
        z.object({
          shopId: z.number().int().positive(),
          serviceId: z.number().int().positive(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        await ownedShop(db, input.shopId, ctx.user.id);
        await db
          .update(services)
          .set({ active: false })
          .where(
            and(
              eq(services.id, input.serviceId),
              eq(services.shopId, input.shopId),
            ),
          );
        return { success: true };
      }),
    saveHours: protectedProcedure
      .input(
        z.object({
          shopId: z.number().int().positive(),
          weekday: z.number().int().min(0).max(6),
          opensAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          closesAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          slotMinutes: z.number().int().min(10).max(180),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        await ownedShop(db, input.shopId, ctx.user.id);
        if (input.closesAt <= input.opensAt)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Kapanış saati açılış saatinden sonra olmalı.",
          });
        await db
          .delete(shopHours)
          .where(
            and(
              eq(shopHours.shopId, input.shopId),
              eq(shopHours.weekday, input.weekday),
            ),
          );
        await db.insert(shopHours).values(input);
        return { success: true };
      }),
    availability: publicProcedure
      .input(
        z.object({
          shopId: z.number().int().positive(),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          durationMinutes: z.number().int().min(5).max(600).default(30),
        }),
      )
      .query(async ({ input }) => {
        const db = await database();
        const localNoon = new Date(`${input.date}T12:00:00+03:00`);
        if (Number.isNaN(localNoon.getTime()))
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Tarih biçimi geçersiz.",
          });
        const weekday = localNoon.getUTCDay();
        const [hours] = await db
          .select()
          .from(shopHours)
          .where(
            and(
              eq(shopHours.shopId, input.shopId),
              eq(shopHours.weekday, weekday),
            ),
          )
          .limit(1);
        if (!hours) return [];
        const [openHour, openMinute] = hours.opensAt.split(":").map(Number);
        const [closeHour, closeMinute] = hours.closesAt.split(":").map(Number);
        const open = openHour * 60 + openMinute;
        const close = closeHour * 60 + closeMinute;
        const dayStart = new Date(`${input.date}T00:00:00+03:00`);
        const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
        const existing = await db
          .select()
          .from(appointments)
          .where(
            and(
              eq(appointments.shopId, input.shopId),
              gte(appointments.startsAt, dayStart),
              lt(appointments.startsAt, dayEnd),
            ),
          );
        const slots: Array<{ time: string; available: boolean }> = [];
        for (
          let minute = open;
          minute + input.durationMinutes <= close;
          minute += hours.slotMinutes
        ) {
          const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
          const start = new Date(`${input.date}T${time}:00+03:00`);
          const end = start.getTime() + input.durationMinutes * 60000;
          const busy = existing.some(
            (booking) =>
              ["requested", "accepted"].includes(booking.status) &&
              booking.startsAt.getTime() < end &&
              booking.startsAt.getTime() + booking.durationMinutes * 60000 >
                start.getTime(),
          );
          slots.push({
            time,
            available: !busy && start.getTime() > Date.now(),
          });
        }
        return slots;
      }),
    createAppointment: protectedProcedure
      .input(
        z.object({
          shopId: z.number().int().positive(),
          serviceId: z.number().int().positive().optional(),
          startsAt: z.string().datetime(),
          customService: z.string().trim().max(160).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        const shop = await db
          .select()
          .from(shops)
          .where(eq(shops.id, input.shopId))
          .limit(1)
          .then((rows) => rows[0]);
        if (!shop)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Salon bulunamadı.",
          });
        const start = new Date(input.startsAt);
        if (start <= new Date())
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Geçmiş bir saat için randevu alınamaz.",
          });
        let name = input.customService?.trim() ?? "";
        let duration = 30;
        let price = 0;
        let serviceId: number | null = null;
        if (input.serviceId) {
          const [service] = await db
            .select()
            .from(services)
            .where(
              and(
                eq(services.id, input.serviceId),
                eq(services.shopId, shop.id),
                eq(services.active, true),
              ),
            )
            .limit(1);
          if (!service)
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Hizmet bulunamadı.",
            });
          name = service.name;
          duration = service.durationMinutes;
          price = service.priceKurus;
          serviceId = service.id;
        }
        if (!name)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Hizmet seçin veya isteğinizi yazın.",
          });
        const local = localClock(start, "Europe/Istanbul");
        const [hours] = await db
          .select()
          .from(shopHours)
          .where(
            and(
              eq(shopHours.shopId, shop.id),
              eq(shopHours.weekday, local.weekday),
            ),
          )
          .limit(1);
        const closeMinutes =
          Number(hours?.closesAt.slice(0, 2) ?? 0) * 60 +
          Number(hours?.closesAt.slice(3) ?? 0);
        if (
          !hours ||
          local.clock < hours.opensAt ||
          local.minutes + duration > closeMinutes ||
          (local.minutes -
            Number(hours.opensAt.slice(0, 2)) * 60 -
            Number(hours.opensAt.slice(3))) %
            hours.slotMinutes !==
            0
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Bu saat salonun tanımlı randevu aralıklarında değil.",
          });
        }
        const dayStart = new Date(`${local.localDate}T00:00:00+03:00`);
        const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
        const sameDay = await db
          .select()
          .from(appointments)
          .where(
            and(
              eq(appointments.shopId, shop.id),
              gte(appointments.startsAt, dayStart),
              lt(appointments.startsAt, dayEnd),
            ),
          );
        const endMs = start.getTime() + duration * 60000;
        const collision = sameDay.some(
          (booking) =>
            ["requested", "accepted"].includes(booking.status) &&
            booking.startsAt.getTime() < endMs &&
            booking.startsAt.getTime() + booking.durationMinutes * 60000 >
              start.getTime(),
        );
        if (collision)
          throw new TRPCError({
            code: "CONFLICT",
            message: "Bu saat aralığı artık dolu. Lütfen başka bir saat seçin.",
          });
        await db.insert(appointments).values({
          shopId: shop.id,
          customerId: ctx.user.id,
          serviceId,
          serviceName: name,
          startsAt: start,
          durationMinutes: duration,
          priceKurus: price,
        });
        const [newBooking] = await db
          .select()
          .from(appointments)
          .where(
            and(
              eq(appointments.shopId, shop.id),
              eq(appointments.customerId, ctx.user.id),
            ),
          )
          .orderBy(desc(appointments.id))
          .limit(1);
        await notifyUser(
          shop.ownerId,
          "Yeni randevu talebi",
          `${name} için yeni randevu talebiniz var.`,
          newBooking?.id,
        );
        return newBooking;
      }),
    appointmentsForMe: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      return db
        .select()
        .from(appointments)
        .where(eq(appointments.customerId, ctx.user.id))
        .orderBy(appointments.startsAt);
    }),
    cancelAppointment: protectedProcedure
      .input(z.object({ appointmentId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        const [booking] = await db
          .select()
          .from(appointments)
          .where(eq(appointments.id, input.appointmentId))
          .limit(1);
        if (!booking)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Randevu bulunamadı.",
          });
        if (booking.customerId !== ctx.user.id)
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Bu randevuyu iptal etme yetkiniz yok.",
          });
        if (booking.status !== "requested" && booking.status !== "accepted")
          throw new TRPCError({
            code: "CONFLICT",
            message: "Bu randevu artık iptal edilemez.",
          });
        const [shop] = await db
          .select()
          .from(shops)
          .where(eq(shops.id, booking.shopId))
          .limit(1);
        if (!shop)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Salon bulunamadı.",
          });
        await db
          .update(appointments)
          .set({ status: "cancelled" })
          .where(eq(appointments.id, booking.id));
        await notifyUser(
          shop.ownerId,
          "Randevu iptal edildi",
          `${shop.name} için randevu müşteri tarafından iptal edildi.`,
          booking.id,
        );
        return { success: true };
      }),
    appointmentsForShop: protectedProcedure
      .input(z.object({ shopId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await database();
        await ownedShop(db, input.shopId, ctx.user.id);
        return db
          .select()
          .from(appointments)
          .where(eq(appointments.shopId, input.shopId))
          .orderBy(appointments.startsAt);
      }),
    decideAppointment: protectedProcedure
      .input(
        z.object({
          appointmentId: z.number().int().positive(),
          decision: z.enum(["accepted", "rejected"]),
          message: z.string().trim().max(2000).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        const [booking] = await db
          .select()
          .from(appointments)
          .where(eq(appointments.id, input.appointmentId))
          .limit(1);
        if (!booking)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Randevu bulunamadı.",
          });
        const shop = await ownedShop(db, booking.shopId, ctx.user.id);
        if (booking.status !== "requested")
          throw new TRPCError({
            code: "CONFLICT",
            message: "Bu randevu daha önce yanıtlanmış.",
          });
        await db
          .update(appointments)
          .set({ status: input.decision })
          .where(eq(appointments.id, booking.id));
        const response =
          input.message?.trim() ||
          (input.decision === "accepted"
            ? "Randevunuz onaylandı."
            : "Bu saat için uygun değiliz. Mesaj kutusundan alternatif saatler önerebilirsiniz.");
        await db.insert(messages).values({
          appointmentId: booking.id,
          senderId: ctx.user.id,
          body: response,
        });
        await notifyUser(
          booking.customerId,
          input.decision === "accepted"
            ? "Randevu onaylandı"
            : "Randevu talebine yanıt",
          `${shop.name}: ${response}`,
          booking.id,
        );
        return { success: true };
      }),
    sendMessage: protectedProcedure
      .input(
        z.object({
          appointmentId: z.number().int().positive(),
          body: z.string().trim().min(1).max(2000),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        const [booking] = await db
          .select()
          .from(appointments)
          .where(eq(appointments.id, input.appointmentId))
          .limit(1);
        if (!booking)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Randevu bulunamadı.",
          });
        const shop = await db
          .select()
          .from(shops)
          .where(eq(shops.id, booking.shopId))
          .limit(1)
          .then((rows) => rows[0]);
        if (
          !shop ||
          (ctx.user.id !== shop.ownerId && ctx.user.id !== booking.customerId)
        )
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Bu konuşmaya erişim yetkiniz yok.",
          });
        await db.insert(messages).values({
          appointmentId: booking.id,
          senderId: ctx.user.id,
          body: input.body,
        });
        const other =
          ctx.user.id === shop.ownerId ? booking.customerId : shop.ownerId;
        await notifyUser(
          other,
          "Yeni randevu mesajı",
          `${shop.name}: ${input.body.slice(0, 180)}`,
          booking.id,
        );
        return { success: true };
      }),
    listMessages: protectedProcedure
      .input(z.object({ appointmentId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await database();
        const [booking] = await db
          .select()
          .from(appointments)
          .where(eq(appointments.id, input.appointmentId))
          .limit(1);
        if (!booking)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Randevu bulunamadı.",
          });
        const shop = await db
          .select()
          .from(shops)
          .where(eq(shops.id, booking.shopId))
          .limit(1)
          .then((rows) => rows[0]);
        if (
          !shop ||
          (ctx.user.id !== shop.ownerId && ctx.user.id !== booking.customerId)
        )
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Bu konuşmaya erişim yetkiniz yok.",
          });
        return db
          .select()
          .from(messages)
          .where(eq(messages.appointmentId, booking.id))
          .orderBy(messages.createdAt);
      }),
    myNotifications: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      return db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, ctx.user.id))
        .orderBy(notifications.createdAt);
    }),
    registerPushToken: protectedProcedure
      .input(
        z.object({
          token: z.string().min(10).max(512),
          platform: z.enum(["ios", "android"]),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        await db
          .insert(pushTokens)
          .values({ userId: ctx.user.id, ...input })
          .onDuplicateKeyUpdate({
            set: { userId: ctx.user.id, platform: input.platform },
          });
        return { success: true };
      }),
  }),
});

export type AppRouter = typeof appRouter;
