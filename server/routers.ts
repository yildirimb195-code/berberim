import { randomInt } from "node:crypto";
import { and, desc, eq, gte, lt } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  appointments,
  barbers,
  barberBlockedSlots,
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
import { signSessionToken } from "./_core/session";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { ONE_YEAR_MS } from "../shared/const";

const PUSH_API_URL = ["https://exp.host", "--/api/v2/push/send"].join("/");
const PHOTON_GEOCODE_URL = "https://photon.komoot.io/api/";
const OPEN_METEO_GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";
const PHONE_CODE_TTL_MS = 10 * 60 * 1000;
const PHONE_CODE_RESEND_DELAY_MS = 30 * 1000;
const PHONE_CODE_MAX_ATTEMPTS = 5;

type RegistrationRole = "user" | "barber" | "staff";
type PhoneVerificationChallenge = {
  name: string;
  phone: string;
  originalPhone: string;
  role: RegistrationRole;
  userId: number | null;
  code: string;
  createdAt: number;
  expiresAt: number;
  attempts: number;
};
const phoneVerificationChallenges = new Map<
  string,
  PhoneVerificationChallenge
>();

async function database() {
  const db = await getDb();
  if (!db)
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Veritabanı şu anda kullanılamıyor.",
    });
  return db;
}

function normalizePhoneNumber(value: string) {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 10) digits = `90${digits}`;
  else if (digits.startsWith("0") && digits.length === 11) {
    digits = `90${digits.slice(1)}`;
  }
  if (digits.length < 10 || digits.length > 15) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Telefon numarası ülke koduyla birlikte geçerli olmalıdır.",
    });
  }
  return `+${digits}`;
}

async function requireVerifiedPhone(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  userId: number,
) {
  const [user] = await db
    .select({ phoneVerified: users.phoneVerified })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user?.phoneVerified) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Bu işlemi yapmak için önce telefon numaranızı doğrulayın.",
    });
  }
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

async function getManagedBarber(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  userId: number,
  role: string,
  barberId?: number,
) {
  if (role === "staff") {
    const [barber] = await db
      .select()
      .from(barbers)
      .where(and(eq(barbers.userId, userId), eq(barbers.active, true)))
      .limit(1);
    if (!barber || (barberId !== undefined && barber.id !== barberId))
      throw new TRPCError({
        code: "FORBIDDEN",
        message:
          "Yalnızca eşleştirildiğiniz ustanın saatlerini yönetebilirsiniz.",
      });
    return barber;
  }
  if (role === "barber" && barberId !== undefined) {
    const [barber] = await db
      .select()
      .from(barbers)
      .where(and(eq(barbers.id, barberId), eq(barbers.active, true)))
      .limit(1);
    if (!barber)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Aktif usta bulunamadı.",
      });
    await ownedShop(db, barber.shopId, userId);
    return barber;
  }
  throw new TRPCError({
    code: "FORBIDDEN",
    message: "Bu usta saatlerini yönetme yetkiniz yok.",
  });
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
  const photonUrl = `${PHOTON_GEOCODE_URL}?q=${encodeURIComponent(`${address} Türkiye`)}&limit=1`;
  let photonError: unknown;

  try {
    const response = await fetch(photonUrl, {
      headers: { "Accept-Language": "tr" },
    });
    if (response.ok) {
      const result = (await response.json()) as {
        features?: {
          geometry?: {
            coordinates?: number[];
          };
        }[];
      };
      const coordinates = result.features?.[0]?.geometry?.coordinates;
      const longitude = coordinates?.[0] ?? NaN;
      const latitude = coordinates?.[1] ?? NaN;
      if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
        return { latitude, longitude };
      }
    } else {
      photonError = new Error(`Photon returned HTTP ${response.status}`);
    }
  } catch (error) {
    photonError = error;
  }

  const openMeteoUrl = `${OPEN_METEO_GEOCODE_URL}?name=${encodeURIComponent(address)}&count=1&language=tr`;
  let fallbackResult: {
    results?: {
      latitude?: number;
      longitude?: number;
    }[];
  };
  try {
    const response = await fetch(openMeteoUrl);
    if (!response.ok) {
      throw new Error(`Open-Meteo returned HTTP ${response.status}`);
    }
    fallbackResult = (await response.json()) as typeof fallbackResult;
  } catch (error) {
    console.warn(
      "[Geocoding] Photon and Open-Meteo requests failed",
      photonError instanceof Error
        ? photonError.message
        : "Photon returned no coordinates",
      error instanceof Error ? error.message : "Open-Meteo unavailable",
    );
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message: "Konum servislerine ulaşılamadı; lütfen tekrar deneyin.",
      cause: error,
    });
  }

  const location = fallbackResult.results?.[0];
  const latitude = location?.latitude ?? NaN;
  const longitude = location?.longitude ?? NaN;

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Bu adres haritada bulunamadı. İl, ilçe veya mahalle bilgisini açıkça yazıp tekrar deneyin.",
    });
  }

  return { latitude, longitude };
}

async function resolveShopCoordinates(
  address: string,
  latitude?: number,
  longitude?: number,
) {
  if ((latitude === undefined) !== (longitude === undefined)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Enlem ve boylam birlikte gönderilmelidir.",
    });
  }
  if (latitude !== undefined && longitude !== undefined) {
    return { latitude, longitude };
  }
  return geocodeAddress(address);
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(({ ctx }) => ctx.user),
    requestPhoneVerification: publicProcedure
      .input(
        z.object({
          name: z.string().trim().min(2).max(160),
          phone: z.string().trim().min(10).max(32),
          role: z.enum(["user", "barber", "staff"]),
        }),
      )
      .mutation(({ ctx, input }) => {
        const phone = normalizePhoneNumber(input.phone);
        const now = Date.now();
        for (const [challengePhone, challenge] of phoneVerificationChallenges) {
          if (challenge.expiresAt <= now) {
            phoneVerificationChallenges.delete(challengePhone);
          }
        }
        const existingChallenge = phoneVerificationChallenges.get(phone);
        if (
          existingChallenge &&
          now - existingChallenge.createdAt < PHONE_CODE_RESEND_DELAY_MS
        ) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Yeni kod istemeden önce lütfen biraz bekleyin.",
          });
        }
        const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
        const expiresAt = now + PHONE_CODE_TTL_MS;
        phoneVerificationChallenges.set(phone, {
          name: input.name,
          phone,
          originalPhone: input.phone,
          role: input.role,
          userId: ctx.user?.id ?? null,
          code,
          createdAt: now,
          expiresAt,
          attempts: 0,
        });
        return { phone, code, expiresAt: new Date(expiresAt) };
      }),
    verifyPhoneCode: publicProcedure
      .input(
        z.object({
          phone: z.string().trim().min(10).max(32),
          code: z.string().regex(/^\d{6}$/),
        }),
      )
      .mutation(async ({ input }) => {
        const phone = normalizePhoneNumber(input.phone);
        const challenge = phoneVerificationChallenges.get(phone);
        if (!challenge || challenge.expiresAt <= Date.now()) {
          phoneVerificationChallenges.delete(phone);
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Doğrulama kodu bulunamadı veya süresi doldu.",
          });
        }
        challenge.attempts += 1;
        if (challenge.code !== input.code) {
          if (challenge.attempts >= PHONE_CODE_MAX_ATTEMPTS) {
            phoneVerificationChallenges.delete(phone);
            throw new TRPCError({
              code: "TOO_MANY_REQUESTS",
              message: "Çok fazla hatalı kod girildi. Yeni kod isteyin.",
            });
          }
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Doğrulama kodu hatalı.",
          });
        }
        phoneVerificationChallenges.delete(phone);
        const db = await database();
        let user: typeof users.$inferSelect | undefined;
        if (challenge.userId !== null) {
          [user] = await db
            .select()
            .from(users)
            .where(eq(users.id, challenge.userId))
            .limit(1);
        }
        const [userByPhone] = await db
          .select()
          .from(users)
          .where(eq(users.phone, phone))
          .limit(1);
        if (user && userByPhone && user.id !== userByPhone.id) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "Bu telefon numarası başka bir hesaba bağlı.",
          });
        }
        const openId = `local_phone_${phone.slice(1)}`;
        user ??= userByPhone;
        if (!user && challenge.originalPhone !== phone) {
          [user] = await db
            .select()
            .from(users)
            .where(eq(users.phone, challenge.originalPhone))
            .limit(1);
        }
        if (!user) {
          [user] = await db
            .select()
            .from(users)
            .where(eq(users.openId, openId))
            .limit(1);
        }
        if (user) {
          await db
            .update(users)
            .set({
              name: challenge.name,
              phone,
              phoneVerified: true,
              role: user.role === "admin" ? "admin" : challenge.role,
              lastSignedIn: new Date(),
            })
            .where(eq(users.id, user.id));
          [user] = await db
            .select()
            .from(users)
            .where(eq(users.id, user.id))
            .limit(1);
        } else {
          await db.insert(users).values({
            openId,
            name: challenge.name,
            email: null,
            phone,
            phoneVerified: true,
            loginMethod: "whatsapp",
            role: challenge.role,
            lastSignedIn: new Date(),
          });
          [user] = await db
            .select()
            .from(users)
            .where(eq(users.openId, openId))
            .limit(1);
        }
        if (!user) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Kullanıcı oturumu oluşturulamadı.",
          });
        }
        const sessionToken = await signSessionToken(
          {
            openId: user.openId,
            appId: "berberim",
            name: user.name ?? challenge.name,
          },
          { expiresInMs: ONE_YEAR_MS },
        );
        return { token: sessionToken, user };
      }),
    quickLogin: publicProcedure
      .input(
        z.object({
          name: z.string().trim().min(1).max(160),
          email: z.string().trim().email().max(320),
          phone: z.string().trim().min(10).max(32),
          role: z.enum(["user", "barber", "staff"]),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        if (process.env.NODE_ENV === "production") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              "Doğrulamasız hızlı giriş yalnızca prototip ortamında kullanılabilir.",
          });
        }

        const db = await database();
        const email = input.email.toLowerCase();
        const [existingUser] = await db
          .select()
          .from(users)
          .where(eq(users.email, email))
          .limit(1);

        let user: typeof existingUser;
        if (existingUser) {
          await db
            .update(users)
            .set({
              name: input.name,
              phone: input.phone,
              phoneVerified: false,
              role: existingUser.role === "admin" ? "admin" : input.role,
              lastSignedIn: new Date(),
            })
            .where(eq(users.id, existingUser.id));
          [user] = await db
            .select()
            .from(users)
            .where(eq(users.id, existingUser.id))
            .limit(1);
        } else {
          const openId = `local_${email}`;
          await db.insert(users).values({
            openId,
            name: input.name,
            email,
            phone: input.phone,
            phoneVerified: false,
            loginMethod: "email",
            role: input.role,
            lastSignedIn: new Date(),
          });
          [user] = await db
            .select()
            .from(users)
            .where(eq(users.openId, openId))
            .limit(1);
        }

        if (!user) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Kullanıcı oturumu oluşturulamadı.",
          });
        }

        const sessionToken = await signSessionToken(
          {
            openId: user.openId,
            appId: "berberim",
            name: user.name ?? input.name,
          },
          { expiresInMs: ONE_YEAR_MS },
        );
        return { token: sessionToken, user };
      }),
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
      const [shopList, activeBarbers] = await Promise.all([
        db.select().from(shops),
        db.select().from(barbers).where(eq(barbers.active, true)),
      ]);
      const barbersByShop = new Map<
        number,
        { id: number; name: string; title: string | null }[]
      >();
      for (const barber of activeBarbers) {
        const shopBarbers = barbersByShop.get(barber.shopId) ?? [];
        shopBarbers.push({
          id: barber.id,
          name: barber.name,
          title: barber.title,
        });
        barbersByShop.set(barber.shopId, shopBarbers);
      }
      return shopList.map((shop) => ({
        ...shop,
        barbers: barbersByShop.get(shop.id) ?? [],
      }));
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
        const shopBarbers = await db
          .select({
            id: barbers.id,
            shopId: barbers.shopId,
            name: barbers.name,
            title: barbers.title,
            active: barbers.active,
          })
          .from(barbers)
          .where(and(eq(barbers.shopId, shop.id), eq(barbers.active, true)));
        return { shop, services: catalog, hours, barbers: shopBarbers };
      }),
    myShops: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      return db.select().from(shops).where(eq(shops.ownerId, ctx.user.id));
    }),
    myBarber: protectedProcedure.query(async ({ ctx }) => {
      if (ctx.user.role !== "staff") return null;
      const db = await database();
      const [barber] = await db
        .select()
        .from(barbers)
        .where(and(eq(barbers.userId, ctx.user.id), eq(barbers.active, true)))
        .limit(1);
      return barber ?? null;
    }),
    createShop: protectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(2).max(160),
          description: z.string().max(4000).optional(),
          address: z.string().trim().min(5).max(2000),
          phone: z.string().trim().min(10).max(32),
          latitude: z.number().min(-90).max(90).optional(),
          longitude: z.number().min(-180).max(180).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        await requireVerifiedPhone(db, ctx.user.id);
        const point = await resolveShopCoordinates(
          input.address,
          input.latitude,
          input.longitude,
        );
        await db.insert(shops).values({
          ...input,
          ...point,
          ownerId: ctx.user.id,
          description: input.description ?? null,
          phone: input.phone,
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
          phone: z.string().trim().min(10).max(32),
          latitude: z.number().min(-90).max(90).optional(),
          longitude: z.number().min(-180).max(180).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        await ownedShop(db, input.shopId, ctx.user.id);
        const point = await resolveShopCoordinates(
          input.address,
          input.latitude,
          input.longitude,
        );
        const { shopId, ...values } = input;
        await db
          .update(shops)
          .set({
            ...values,
            ...point,
            description: values.description ?? null,
            phone: values.phone,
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
    saveBarber: protectedProcedure
      .input(
        z.object({
          shopId: z.number().int().positive(),
          barberId: z.number().int().positive().optional(),
          name: z.string().trim().min(2).max(160),
          title: z.string().trim().max(120).optional(),
          staffPhone: z.string().trim().min(10).max(32).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        await ownedShop(db, input.shopId, ctx.user.id);
        const { barberId, staffPhone, ...values } = input;
        let linkedUserId: number | undefined;
        if (staffPhone) {
          const phone = normalizePhoneNumber(staffPhone);
          const [staffUser] = await db
            .select({
              id: users.id,
              role: users.role,
              phoneVerified: users.phoneVerified,
            })
            .from(users)
            .where(eq(users.phone, phone))
            .limit(1);
          if (
            !staffUser ||
            staffUser.role !== "staff" ||
            !staffUser.phoneVerified
          )
            throw new TRPCError({
              code: "BAD_REQUEST",
              message:
                "Bu telefon numarasıyla doğrulanmış bir Usta hesabı bulunamadı.",
            });
          const [existingLink] = await db
            .select({ id: barbers.id })
            .from(barbers)
            .where(eq(barbers.userId, staffUser.id))
            .limit(1);
          if (existingLink && existingLink.id !== barberId)
            throw new TRPCError({
              code: "CONFLICT",
              message: "Bu Usta hesabı başka bir salonla eşleştirilmiş.",
            });
          linkedUserId = staffUser.id;
        }
        const row = {
          ...values,
          title: values.title?.trim() || null,
          ...(linkedUserId !== undefined ? { userId: linkedUserId } : {}),
        };
        if (barberId) {
          const [existing] = await db
            .select()
            .from(barbers)
            .where(
              and(eq(barbers.id, barberId), eq(barbers.shopId, input.shopId)),
            )
            .limit(1);
          if (!existing)
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Usta bulunamadı.",
            });
          await db.update(barbers).set(row).where(eq(barbers.id, barberId));
          return { id: barberId };
        }
        await db.insert(barbers).values(row);
        return { success: true };
      }),
    deleteBarber: protectedProcedure
      .input(
        z.object({
          shopId: z.number().int().positive(),
          barberId: z.number().int().positive(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        await ownedShop(db, input.shopId, ctx.user.id);
        const [barber] = await db
          .select()
          .from(barbers)
          .where(
            and(
              eq(barbers.id, input.barberId),
              eq(barbers.shopId, input.shopId),
              eq(barbers.active, true),
            ),
          )
          .limit(1);
        if (!barber)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Aktif usta bulunamadı.",
          });
        await db
          .update(barbers)
          .set({ active: false, userId: null })
          .where(eq(barbers.id, barber.id));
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
    getBarberBlockedSlots: protectedProcedure
      .input(
        z.object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          barberId: z.number().int().positive().optional(),
        }),
      )
      .query(async ({ ctx, input }) => {
        const db = await database();
        const barber = await getManagedBarber(
          db,
          ctx.user.id,
          ctx.user.role,
          input.barberId,
        );
        return db
          .select()
          .from(barberBlockedSlots)
          .where(
            and(
              eq(barberBlockedSlots.barberId, barber.id),
              eq(barberBlockedSlots.date, input.date),
            ),
          );
      }),
    toggleBarberSlot: protectedProcedure
      .input(
        z.object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          barberId: z.number().int().positive().optional(),
          reason: z.string().trim().max(120).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        const barber = await getManagedBarber(
          db,
          ctx.user.id,
          ctx.user.role,
          input.barberId,
        );
        const localNoon = new Date(`${input.date}T12:00:00+03:00`);
        if (
          Number.isNaN(localNoon.getTime()) ||
          localNoon.toISOString().slice(0, 10) !== input.date
        )
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Tarih biçimi geçersiz.",
          });
        const [hours] = await db
          .select()
          .from(shopHours)
          .where(
            and(
              eq(shopHours.shopId, barber.shopId),
              eq(shopHours.weekday, localNoon.getUTCDay()),
            ),
          )
          .limit(1);
        const slotStart =
          Number(input.time.slice(0, 2)) * 60 + Number(input.time.slice(3));
        const opensAt =
          Number(hours?.opensAt.slice(0, 2) ?? 0) * 60 +
          Number(hours?.opensAt.slice(3) ?? 0);
        const closesAt =
          Number(hours?.closesAt.slice(0, 2) ?? 0) * 60 +
          Number(hours?.closesAt.slice(3) ?? 0);
        if (
          !hours ||
          slotStart < opensAt ||
          slotStart + hours.slotMinutes > closesAt ||
          (slotStart - opensAt) % hours.slotMinutes !== 0
        )
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Bu saat salonun tanımlı çalışma saatlerinde değil.",
          });
        const [existing] = await db
          .select({ id: barberBlockedSlots.id })
          .from(barberBlockedSlots)
          .where(
            and(
              eq(barberBlockedSlots.barberId, barber.id),
              eq(barberBlockedSlots.date, input.date),
              eq(barberBlockedSlots.time, input.time),
            ),
          )
          .limit(1);
        if (existing) {
          await db
            .delete(barberBlockedSlots)
            .where(eq(barberBlockedSlots.id, existing.id));
          return { closed: false };
        }
        await db.insert(barberBlockedSlots).values({
          barberId: barber.id,
          date: input.date,
          time: input.time,
          reason: input.reason?.trim() || "Mola",
        });
        return { closed: true };
      }),
    checkMorningReminder: protectedProcedure.mutation(async ({ ctx }) => {
      if (ctx.user.role !== "barber" && ctx.user.role !== "staff")
        return { sent: false };
      const db = await database();
      if (ctx.user.role === "staff") {
        const [barber] = await db
          .select({ id: barbers.id })
          .from(barbers)
          .where(and(eq(barbers.userId, ctx.user.id), eq(barbers.active, true)))
          .limit(1);
        if (!barber) return { sent: false };
      } else {
        const [shop] = await db
          .select({ id: shops.id })
          .from(shops)
          .where(eq(shops.ownerId, ctx.user.id))
          .limit(1);
        if (!shop) return { sent: false };
      }
      const now = new Date();
      const local = localClock(now, "Europe/Istanbul");
      if (local.clock < "08:00" || local.clock > "11:30")
        return { sent: false };
      const title = "☀️ Günaydın!";
      const startOfDay = new Date(`${local.localDate}T00:00:00+03:00`);
      const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
      const [alreadySent] = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, ctx.user.id),
            eq(notifications.title, title),
            gte(notifications.createdAt, startOfDay),
            lt(notifications.createdAt, endOfDay),
          ),
        )
        .limit(1);
      if (alreadySent) return { sent: false };
      await notifyUser(
        ctx.user.id,
        title,
        "Bugünkü açık çalışma saatlerini kontrol edip düzenlemeyi unutma.",
      );
      return { sent: true };
    }),
    availability: publicProcedure
      .input(
        z.object({
          shopId: z.number().int().positive(),
          barberId: z.number().int().positive().optional(),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          durationMinutes: z.number().int().min(5).max(600).default(30),
        }),
      )
      .query(async ({ input }) => {
        const db = await database();
        if (input.barberId) {
          const [barber] = await db
            .select()
            .from(barbers)
            .where(
              and(
                eq(barbers.id, input.barberId),
                eq(barbers.shopId, input.shopId),
                eq(barbers.active, true),
              ),
            )
            .limit(1);
          if (!barber)
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Seçilen usta bu salonda bulunamadı.",
            });
        }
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
        const blockedSlots = input.barberId
          ? await db
              .select()
              .from(barberBlockedSlots)
              .where(
                and(
                  eq(barberBlockedSlots.barberId, input.barberId),
                  eq(barberBlockedSlots.date, input.date),
                ),
              )
          : [];
        const slots: Array<{
          time: string;
          available: boolean;
          blocked: boolean;
          reason: string | null;
        }> = [];
        for (
          let minute = open;
          minute + input.durationMinutes <= close;
          minute += hours.slotMinutes
        ) {
          const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
          const start = new Date(`${input.date}T${time}:00+03:00`);
          const end = start.getTime() + input.durationMinutes * 60000;
          const blockedSlot = blockedSlots.find((slot) => {
            const blockedStart = new Date(
              `${input.date}T${slot.time}:00+03:00`,
            ).getTime();
            return (
              blockedStart < end &&
              blockedStart + hours.slotMinutes * 60000 > start.getTime()
            );
          });
          const busy = existing.some(
            (booking) =>
              (input.barberId === undefined ||
                booking.barberId === input.barberId) &&
              ["requested", "accepted"].includes(booking.status) &&
              booking.startsAt.getTime() < end &&
              booking.startsAt.getTime() + booking.durationMinutes * 60000 >
                start.getTime(),
          );
          slots.push({
            time,
            available: !busy && !blockedSlot && start.getTime() > Date.now(),
            blocked: !!blockedSlot,
            reason: blockedSlot?.reason ?? null,
          });
        }
        return slots;
      }),
    createAppointment: protectedProcedure
      .input(
        z.object({
          shopId: z.number().int().positive(),
          serviceId: z.number().int().positive().optional(),
          barberId: z.number().int().positive().optional(),
          startsAt: z.string().datetime(),
          customService: z.string().trim().max(160).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        await requireVerifiedPhone(db, ctx.user.id);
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
        const [pendingAppointment] = await db
          .select({ id: appointments.id })
          .from(appointments)
          .where(
            and(
              eq(appointments.customerId, ctx.user.id),
              eq(appointments.status, "requested"),
            ),
          )
          .limit(1);
        if (pendingAppointment)
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "Onay bekleyen mevcut bir randevu talebiniz sonuçlanmadan yeni randevu alamazsınız.",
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
        let barber: typeof barbers.$inferSelect | undefined;
        if (input.barberId) {
          [barber] = await db
            .select()
            .from(barbers)
            .where(
              and(
                eq(barbers.id, input.barberId),
                eq(barbers.shopId, shop.id),
                eq(barbers.active, true),
              ),
            )
            .limit(1);
          if (!barber)
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Seçilen usta bu salonda bulunamadı.",
            });
        }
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
        const blockedSlots = barber
          ? await db
              .select()
              .from(barberBlockedSlots)
              .where(
                and(
                  eq(barberBlockedSlots.barberId, barber.id),
                  eq(barberBlockedSlots.date, local.localDate),
                ),
              )
          : [];
        const blockedCollision = blockedSlots.some((slot) => {
          const blockedStart = new Date(
            `${local.localDate}T${slot.time}:00+03:00`,
          ).getTime();
          return (
            blockedStart < endMs &&
            blockedStart + hours.slotMinutes * 60000 > start.getTime()
          );
        });
        if (blockedCollision)
          throw new TRPCError({
            code: "CONFLICT",
            message: "Bu saat usta tarafından kapalı olarak işaretlendi.",
          });
        const collision = sameDay.some(
          (booking) =>
            (input.barberId === undefined ||
              booking.barberId === input.barberId) &&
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
          barberId: barber?.id ?? null,
          barberName: barber?.name ?? null,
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
        if (barber?.userId && barber.userId !== shop.ownerId) {
          await notifyUser(
            barber.userId,
            "Yeni randevu talebi",
            `${name} için yeni randevu talebiniz var.`,
            newBooking?.id,
          );
        }
        return newBooking;
      }),
    appointmentsForMe: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      const bookings = await db
        .select({
          appointment: appointments,
          shopName: shops.name,
          shopPhone: shops.phone,
        })
        .from(appointments)
        .innerJoin(shops, eq(appointments.shopId, shops.id))
        .where(eq(appointments.customerId, ctx.user.id))
        .orderBy(appointments.startsAt);
      return bookings.map(({ appointment, shopName, shopPhone }) => ({
        ...appointment,
        shopName,
        shopPhone,
      }));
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
        let staffBarberId: number | undefined;
        if (ctx.user.role === "staff") {
          const [barber] = await db
            .select()
            .from(barbers)
            .where(
              and(
                eq(barbers.userId, ctx.user.id),
                eq(barbers.shopId, input.shopId),
                eq(barbers.active, true),
              ),
            )
            .limit(1);
          if (!barber)
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "Bu salonun randevularını görüntüleme yetkiniz yok.",
            });
          staffBarberId = barber.id;
        } else {
          await ownedShop(db, input.shopId, ctx.user.id);
        }
        const bookings = await db
          .select({
            appointment: appointments,
            customerPhone: users.phone,
          })
          .from(appointments)
          .innerJoin(users, eq(appointments.customerId, users.id))
          .where(
            staffBarberId === undefined
              ? eq(appointments.shopId, input.shopId)
              : and(
                  eq(appointments.shopId, input.shopId),
                  eq(appointments.barberId, staffBarberId),
                ),
          )
          .orderBy(appointments.startsAt);
        return bookings.map(({ appointment, customerPhone }) => ({
          ...appointment,
          customerPhone,
        }));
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
        let shop: typeof shops.$inferSelect;
        if (ctx.user.role === "staff") {
          const barber = await getManagedBarber(
            db,
            ctx.user.id,
            ctx.user.role,
            booking.barberId ?? undefined,
          );
          if (
            barber.shopId !== booking.shopId ||
            booking.barberId !== barber.id
          )
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "Bu randevuya yanıt verme yetkiniz yok.",
            });
          const [linkedShop] = await db
            .select()
            .from(shops)
            .where(eq(shops.id, booking.shopId))
            .limit(1);
          if (!linkedShop)
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Salon bulunamadı.",
            });
          shop = linkedShop;
        } else {
          shop = await ownedShop(db, booking.shopId, ctx.user.id);
        }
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
