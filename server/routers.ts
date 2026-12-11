import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gte, lt, lte, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  appointments,
  barbers,
  barberBlockedSlots,
  emailVerifications,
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
import { ENV } from "./_core/env";

const PUSH_API_URL = ["https://exp.host", "--/api/v2/push/send"].join("/");
const PHOTON_GEOCODE_URL = "https://photon.komoot.io/api/";
const OPEN_METEO_GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";
const EMAIL_CODE_TTL_MS = 10 * 60 * 1000;
const EMAIL_CODE_RESEND_DELAY_MS = 30 * 1000;
const EMAIL_CODE_MAX_ATTEMPTS = 5;
const SLOT_MINUTES = 30;
const RESEND_EMAILS_URL =
  "https://" + ["api", "resend", "com"].join(".") + "/emails";

async function database() {
  const db = await getDb();
  if (!db)
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Veritabanı şu anda kullanılamıyor.",
    });
  return db;
}

async function ensureEmailVerificationsTable(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
) {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS \`email_verifications\` (
      \`email\` varchar(320) NOT NULL,
      \`name\` varchar(160) NOT NULL,
      \`phone\` varchar(32) NOT NULL,
      \`role\` enum('user', 'barber', 'staff') NOT NULL,
      \`codeHash\` varchar(64) NOT NULL,
      \`createdAt\` bigint unsigned NOT NULL,
      \`expiresAt\` bigint unsigned NOT NULL,
      \`attempts\` int unsigned NOT NULL DEFAULT 0,
      PRIMARY KEY (\`email\`)
    )
  `);
}

function hashEmailVerificationCode(code: string) {
  if (!ENV.cookieSecret) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "E-posta doğrulama servisi yapılandırılmamış.",
    });
  }
  return createHmac("sha256", ENV.cookieSecret).update(code).digest("hex");
}

function isEmailVerificationCodeValid(code: string, codeHash: string) {
  if (!/^[\da-f]{64}$/i.test(codeHash)) return false;
  return timingSafeEqual(
    Buffer.from(hashEmailVerificationCode(code), "hex"),
    Buffer.from(codeHash, "hex"),
  );
}

async function sendEmailVerificationCode(email: string, code: string) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    logEmailVerificationCode(email, code);
    return "test" as const;
  }

  let response: Response;
  try {
    response = await fetch(RESEND_EMAILS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "Kuaförüm <onboarding@resend.dev>",
        to: [email],
        subject: `Kuaförüm Doğrulama Kodunuz: ${code}`,
        text: `Kuaförüm e-posta doğrulama kodunuz: ${code}. Bu kod 10 dakika geçerlidir.`,
        html: `<p>Kuaförüm e-posta doğrulama kodunuz:</p><p style="font-size:24px;font-weight:bold;letter-spacing:4px">${code}</p><p>Bu kod 10 dakika geçerlidir.</p>`,
      }),
    });
  } catch (error) {
    console.error("[Email verification] Resend request failed", error);
    return "failed" as const;
  }

  if (!response.ok) {
    const responseBody = await response.text();
    if (
      response.status === 403 &&
      /only send testing emails|test mode/i.test(responseBody)
    ) {
      logEmailVerificationCode(email, code);
      return "test" as const;
    }
    console.error(
      "[Email verification] Resend rejected the email",
      response.status,
    );
    return "failed" as const;
  }
  return "sent" as const;
}

function logEmailVerificationCode(email: string, code: string) {
  console.log(`[Email verification] Development OTP for ${email}: ${code}`);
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

async function requireVerifiedAccount(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  userId: number,
) {
  const [user] = await db
    .select({
      phoneVerified: users.phoneVerified,
      emailVerified: users.emailVerified,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user?.phoneVerified && !user?.emailVerified) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Bu işlemi yapmak için önce e-posta adresinizi doğrulayın.",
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
    if (barber && (barberId === undefined || barber.id === barberId))
      return barber;
    if (barberId === undefined)
      throw new TRPCError({
        code: "FORBIDDEN",
        message:
          "Yalnızca eşleştirildiğiniz ustanın saatlerini yönetebilirsiniz.",
      });
  }
  if (barberId !== undefined) {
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
    if (role !== "staff" && barber.userId === userId) return barber;
    const [shop] = await db
      .select({ ownerId: shops.ownerId })
      .from(shops)
      .where(eq(shops.id, barber.shopId))
      .limit(1);
    if (shop?.ownerId === userId) return barber;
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
    requestEmailVerification: publicProcedure
      .input(
        z.object({
          name: z.string().trim().min(2).max(160),
          email: z.string().trim().email().max(320),
          phone: z.string().trim().min(10).max(32),
          role: z.enum(["user", "barber", "staff"]),
        }),
      )
      .mutation(async ({ input }) => {
        const db = await database();
        await ensureEmailVerificationsTable(db);
        const email = input.email.toLowerCase();
        const phone = normalizePhoneNumber(input.phone);
        const now = Date.now();
        await db
          .delete(emailVerifications)
          .where(lte(emailVerifications.expiresAt, now));
        const [existingChallenge] = await db
          .select({ createdAt: emailVerifications.createdAt })
          .from(emailVerifications)
          .where(eq(emailVerifications.email, email))
          .limit(1);
        if (
          existingChallenge &&
          now - existingChallenge.createdAt < EMAIL_CODE_RESEND_DELAY_MS
        ) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Yeni kod istemeden önce lütfen biraz bekleyin.",
          });
        }
        const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
        const codeHash = hashEmailVerificationCode(code);
        const expiresAt = now + EMAIL_CODE_TTL_MS;
        await db
          .insert(emailVerifications)
          .values({
            email,
            name: input.name,
            phone,
            role: input.role,
            codeHash,
            createdAt: now,
            expiresAt,
            attempts: 0,
          })
          .onDuplicateKeyUpdate({
            set: {
              email,
              name: input.name,
              phone,
              role: input.role,
              codeHash,
              createdAt: now,
              expiresAt,
              attempts: 0,
            },
          });
        const delivery = await sendEmailVerificationCode(email, code);
        if (delivery === "failed") {
          await db
            .delete(emailVerifications)
            .where(
              and(
                eq(emailVerifications.email, email),
                eq(emailVerifications.codeHash, codeHash),
              ),
            );
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message:
              "Doğrulama e-postası gönderilemedi. Lütfen daha sonra tekrar deneyin.",
          });
        }
        return {
          email,
          expiresAt: new Date(expiresAt),
          deliveryMode: delivery,
        };
      }),
    verifyEmailCode: publicProcedure
      .input(
        z.object({
          email: z.string().trim().email().max(320),
          code: z.string().regex(/^\d{6}$/),
        }),
      )
      .mutation(async ({ input }) => {
        const db = await database();
        await ensureEmailVerificationsTable(db);
        const email = input.email.toLowerCase();
        await db
          .delete(emailVerifications)
          .where(lte(emailVerifications.expiresAt, Date.now()));
        const outcome = await db.transaction(async (tx) => {
          const [challenge] = await tx
            .select()
            .from(emailVerifications)
            .where(eq(emailVerifications.email, email))
            .limit(1)
            .for("update");
          const now = Date.now();
          if (!challenge || challenge.expiresAt <= now) {
            if (challenge) {
              await tx
                .delete(emailVerifications)
                .where(eq(emailVerifications.email, email));
            }
            return { kind: "expired" as const };
          }
          if (!isEmailVerificationCodeValid(input.code, challenge.codeHash)) {
            const attempts = challenge.attempts + 1;
            if (attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
              await tx
                .delete(emailVerifications)
                .where(eq(emailVerifications.email, email));
              return { kind: "tooManyAttempts" as const };
            }
            await tx
              .update(emailVerifications)
              .set({ attempts })
              .where(eq(emailVerifications.email, email));
            return { kind: "invalid" as const };
          }

          const [existingUser] = await tx
            .select()
            .from(users)
            .where(eq(users.email, email))
            .limit(1);
          const openId = `local_${email}`;
          let user = existingUser;
          if (!user) {
            [user] = await tx
              .select()
              .from(users)
              .where(eq(users.openId, openId))
              .limit(1);
          }
          if (user) {
            await tx
              .update(users)
              .set({
                name: challenge.name,
                email,
                phone: challenge.phone,
                phoneVerified: user.phoneVerified,
                emailVerified: true,
                loginMethod: "email",
                lastSignedIn: new Date(),
              })
              .where(eq(users.id, user.id));
            [user] = await tx
              .select()
              .from(users)
              .where(eq(users.id, user.id))
              .limit(1);
          } else {
            await tx.insert(users).values({
              openId,
              name: challenge.name,
              email,
              phone: challenge.phone,
              phoneVerified: false,
              emailVerified: true,
              loginMethod: "email",
              role: challenge.role,
              lastSignedIn: new Date(),
            });
            [user] = await tx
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
          await tx
            .delete(emailVerifications)
            .where(eq(emailVerifications.email, email));
          return { kind: "verified" as const, token: sessionToken, user };
        });

        if (outcome.kind === "expired") {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "E-posta doğrulama kodu bulunamadı veya süresi doldu.",
          });
        }
        if (outcome.kind === "tooManyAttempts") {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Çok fazla hatalı kod girildi. Yeni e-posta kodu isteyin.",
          });
        }
        if (outcome.kind === "invalid") {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "E-posta doğrulama kodu hatalı.",
          });
        }
        return { token: outcome.token, user: outcome.user };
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
      const [shopList, activeBarbers, activeServices] = await Promise.all([
        db.select().from(shops),
        db.select().from(barbers).where(eq(barbers.active, true)),
        db
          .select({ shopId: services.shopId, audience: services.audience })
          .from(services)
          .where(eq(services.active, true)),
      ]);
      const barbersByShop = new Map<
        number,
        { id: number; name: string; title: string | null }[]
      >();
      const audiencesByShop = new Map<number, Set<"men" | "women">>();
      for (const barber of activeBarbers) {
        const shopBarbers = barbersByShop.get(barber.shopId) ?? [];
        shopBarbers.push({
          id: barber.id,
          name: barber.name,
          title: barber.title,
        });
        barbersByShop.set(barber.shopId, shopBarbers);
      }
      for (const service of activeServices) {
        const audiences = audiencesByShop.get(service.shopId) ?? new Set();
        audiences.add(service.audience);
        audiencesByShop.set(service.shopId, audiences);
      }
      return shopList.map((shop) => ({
        ...shop,
        barbers: barbersByShop.get(shop.id) ?? [],
        audiences: [...(audiencesByShop.get(shop.id) ?? [])],
      }));
    }),
    shopDetails: publicProcedure
      .input(z.object({ shopId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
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
            phone: barbers.phone,
            active: barbers.active,
          })
          .from(barbers)
          .where(and(eq(barbers.shopId, shop.id), eq(barbers.active, true)));
        return {
          shop,
          services: catalog,
          hours,
          barbers: shopBarbers.map((barber) => ({
            ...barber,
            phone: ctx.user?.id === shop.ownerId ? barber.phone : null,
          })),
        };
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
        await requireVerifiedAccount(db, ctx.user.id);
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
          durationMinutes: z.number().int().min(5).max(600).default(30),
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
          phone: z.string().trim().min(10).max(32).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await database();
        await ownedShop(db, input.shopId, ctx.user.id);
        const { barberId, phone: enteredPhone } = input;
        const phone = enteredPhone ? normalizePhoneNumber(enteredPhone) : null;
        let linkedUserId: number | undefined;
        if (phone) {
          const [staffUser] = await db
            .select({
              id: users.id,
              role: users.role,
              phoneVerified: users.phoneVerified,
              emailVerified: users.emailVerified,
            })
            .from(users)
            .where(eq(users.phone, phone))
            .limit(1);
          if (
            staffUser?.role === "staff" &&
            (staffUser.emailVerified || staffUser.phoneVerified)
          ) {
            const [existingLink] = await db
              .select({ id: barbers.id })
              .from(barbers)
              .where(eq(barbers.userId, staffUser.id))
              .limit(1);
            if (!existingLink || existingLink.id === barberId) {
              linkedUserId = staffUser.id;
            }
          }
        }
        const row = {
          shopId: input.shopId,
          name: input.name,
          phone,
          ...(input.title !== undefined
            ? { title: input.title.trim() || null }
            : {}),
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
          slotMinutes: z.number().int().min(10).max(180).default(SLOT_MINUTES),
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
        const savedHours = await db.transaction(async (tx) => {
          await tx
            .delete(shopHours)
            .where(
              and(
                eq(shopHours.shopId, input.shopId),
                eq(shopHours.weekday, input.weekday),
              ),
            );
          await tx
            .insert(shopHours)
            .values({ ...input, slotMinutes: SLOT_MINUTES });
          const [hours] = await tx
            .select()
            .from(shopHours)
            .where(
              and(
                eq(shopHours.shopId, input.shopId),
                eq(shopHours.weekday, input.weekday),
              ),
            )
            .limit(1);
          if (!hours)
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Çalışma saatleri kaydedilemedi.",
            });
          return hours;
        });
        return { success: true, hours: savedHours };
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
          slotStart + SLOT_MINUTES > closesAt ||
          (slotStart - opensAt) % SLOT_MINUTES !== 0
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
        const slots: {
          time: string;
          available: boolean;
          blocked: boolean;
          reason: string | null;
        }[] = [];
        for (
          let minute = open;
          minute + input.durationMinutes <= close;
          minute += SLOT_MINUTES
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
              blockedStart + SLOT_MINUTES * 60000 > start.getTime()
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
        await requireVerifiedAccount(db, ctx.user.id);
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
            SLOT_MINUTES !==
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
            blockedStart + SLOT_MINUTES * 60000 > start.getTime()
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
        if (!newBooking) {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Randevu talebi kaydedilemedi.",
          });
        }
        const [shopOwner] = await db
          .select({ phone: users.phone })
          .from(users)
          .where(eq(users.id, shop.ownerId))
          .limit(1);
        await notifyUser(
          shop.ownerId,
          "Yeni randevu talebi",
          `${barber?.name ? `Usta: ${barber.name}. ` : ""}${name} için yeni bir randevu talebi var.`,
          newBooking?.id,
        );
        if (barber?.userId && barber.userId !== shop.ownerId) {
          await notifyUser(
            barber.userId,
            "Yeni randevu talebi",
            `${name} için yeni bir randevu talebi var.`,
            newBooking?.id,
          );
        }
        return {
          ...newBooking,
          whatsappPhone: barber?.phone || shopOwner?.phone || shop.phone,
        };
      }),
    appointmentsForMe: protectedProcedure.query(async ({ ctx }) => {
      const db = await database();
      const bookings = await db
        .select({
          appointment: appointments,
          shopName: shops.name,
          shopPhone: shops.phone,
          barberPhone: barbers.phone,
        })
        .from(appointments)
        .innerJoin(shops, eq(appointments.shopId, shops.id))
        .leftJoin(barbers, eq(appointments.barberId, barbers.id))
        .where(eq(appointments.customerId, ctx.user.id))
        .orderBy(appointments.startsAt);
      return bookings.map(
        ({ appointment, shopName, shopPhone, barberPhone }) => ({
          ...appointment,
          shopName,
          shopPhone,
          whatsappPhone: barberPhone || shopPhone,
        }),
      );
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
        const bookingBarberId = booking.barberId;
        if (input.decision === "accepted" && bookingBarberId !== null) {
          await db.transaction(async (tx) => {
            const [lockedBarber] = await tx
              .select({ id: barbers.id })
              .from(barbers)
              .where(
                and(eq(barbers.id, bookingBarberId), eq(barbers.active, true)),
              )
              .limit(1)
              .for("update");
            if (!lockedBarber) {
              throw new TRPCError({
                code: "NOT_FOUND",
                message: "Randevunun ustası artık aktif değil.",
              });
            }
            const [currentBooking] = await tx
              .select()
              .from(appointments)
              .where(eq(appointments.id, booking.id))
              .limit(1)
              .for("update");
            if (!currentBooking || currentBooking.status !== "requested") {
              throw new TRPCError({
                code: "CONFLICT",
                message: "Bu randevu daha önce yanıtlanmış.",
              });
            }
            const local = localClock(
              currentBooking.startsAt,
              "Europe/Istanbul",
            );
            const dayStart = new Date(`${local.localDate}T00:00:00+03:00`);
            const dayEnd = new Date(dayStart.getTime() + 86400000);
            const sameDay = await tx
              .select()
              .from(appointments)
              .where(
                and(
                  eq(appointments.shopId, currentBooking.shopId),
                  gte(appointments.startsAt, dayStart),
                  lt(appointments.startsAt, dayEnd),
                ),
              )
              .for("update");
            const startMs = currentBooking.startsAt.getTime();
            const endMs = startMs + currentBooking.durationMinutes * 60_000;
            const overlappingBooking = sameDay.some(
              (other) =>
                other.id !== currentBooking.id &&
                other.barberId === bookingBarberId &&
                ["requested", "accepted"].includes(other.status) &&
                other.startsAt.getTime() < endMs &&
                other.startsAt.getTime() + other.durationMinutes * 60_000 >
                  startMs,
            );
            if (overlappingBooking) {
              throw new TRPCError({
                code: "CONFLICT",
                message:
                  "Bu ustanın seçilen saat aralığında başka bir randevusu var.",
              });
            }
            const blockedSlots = await tx
              .select()
              .from(barberBlockedSlots)
              .where(
                and(
                  eq(barberBlockedSlots.barberId, bookingBarberId),
                  eq(barberBlockedSlots.date, local.localDate),
                ),
              );
            const overlappingBlockedSlot = blockedSlots.some((slot) => {
              const blockedStart = new Date(
                `${local.localDate}T${slot.time}:00+03:00`,
              ).getTime();
              const blockedDuration = 60_000 * SLOT_MINUTES;
              return (
                blockedStart < endMs && blockedStart + blockedDuration > startMs
              );
            });
            if (overlappingBlockedSlot) {
              throw new TRPCError({
                code: "CONFLICT",
                message: "Bu saat usta tarafından kapalı olarak işaretlendi.",
              });
            }
            await tx
              .update(appointments)
              .set({ status: "accepted" })
              .where(eq(appointments.id, currentBooking.id));
          });
        } else {
          await db
            .update(appointments)
            .set({ status: input.decision })
            .where(eq(appointments.id, booking.id));
        }
        const response =
          input.decision === "accepted"
            ? input.message?.trim() || "Randevunuz onaylandı."
            : `Kuaförünüz uygun değil.${input.message?.trim() ? ` ${input.message.trim()}` : ""}`;
        await db.insert(messages).values({
          appointmentId: booking.id,
          senderId: ctx.user.id,
          body: response,
        });
        await notifyUser(
          booking.customerId,
          input.decision === "accepted"
            ? "Randevu onaylandı"
            : "Randevu talebi reddedildi",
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
