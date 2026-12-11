import Constants from "expo-constants";
import * as Location from "expo-location";
import { ScreenContainer } from "@/components/screen-container";
import { ShopMap } from "@/components/shop-map";
import { trpc } from "@/lib/trpc";
import * as Auth from "@/lib/_core/auth";
import {
  type ComponentRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  KeyboardAvoidingView,
  Image,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

type Page = "Salonlar" | "Randevular" | "Mesajlar" | "Salon yönetimi";
type ShopBarber = {
  id: number;
  name: string;
  title: string | null;
  phone?: string | null;
};
type Shop = {
  id: number;
  name: string;
  description: string | null;
  address: string;
  latitude: number;
  longitude: number;
  phone: string | null;
  ownerId: number;
  barbers?: ShopBarber[];
};
type ScheduleHours = {
  opensAt: string;
  closesAt: string;
  slotMinutes: number;
};
type BlockedSlot = { time: string; reason: string };

function getIstanbulToday() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function getIstanbulWeekday(date: string) {
  return new Date(`${date}T12:00:00+03:00`).getUTCDay();
}

function getWhatsAppUrl(phone: string, message: string) {
  let cleanPhone = phone.replace(/\D/g, "");
  if (cleanPhone.startsWith("00")) cleanPhone = cleanPhone.slice(2);
  if (cleanPhone.startsWith("0")) cleanPhone = `90${cleanPhone.slice(1)}`;
  else if (cleanPhone.length === 10) cleanPhone = `90${cleanPhone}`;
  if (!cleanPhone) return null;
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}

function getScheduleTimes(hours?: ScheduleHours) {
  if (!hours) return [];
  const toMinutes = (time: string) =>
    Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const opensAt = toMinutes(hours.opensAt);
  const closesAt = toMinutes(hours.closesAt);
  const times: string[] = [];
  for (
    let minute = opensAt;
    minute + hours.slotMinutes <= closesAt;
    minute += hours.slotMinutes
  ) {
    times.push(
      `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`,
    );
  }
  return times;
}

const C = {
  ink: "#252A24",
  olive: "#596B50",
  paper: "#F5F2EA",
  white: "#FFFFFF",
  muted: "#777B72",
  line: "#E7E4DB",
  soft: "#E9EDE5",
  navy: "#243A5E",
  amber: "#A57B36",
};
const WEEKDAYS = [
  "Pazar",
  "Pazartesi",
  "Salı",
  "Çarşamba",
  "Perşembe",
  "Cuma",
  "Cumartesi",
];
const SUGGESTIONS = [
  { audience: "men", category: "hair", name: "Saç kesimi", duration: 30 },
  {
    audience: "men",
    category: "hair",
    name: "Saç yıkama ve şekillendirme",
    duration: 30,
  },
  { audience: "men", category: "hair", name: "Saç boyama", duration: 90 },
  { audience: "men", category: "beard", name: "Sakal kesimi", duration: 20 },
  {
    audience: "men",
    category: "beard",
    name: "Sakal şekillendirme",
    duration: 30,
  },
  { audience: "men", category: "care", name: "Yüz maskesi", duration: 30 },
  { audience: "men", category: "care", name: "Manikür", duration: 40 },
  { audience: "men", category: "care", name: "Pedikür", duration: 45 },
  { audience: "women", category: "hair", name: "Saç kesimi", duration: 45 },
  { audience: "women", category: "hair", name: "Fön", duration: 30 },
  { audience: "women", category: "hair", name: "Saç boyama", duration: 120 },
  { audience: "women", category: "hair", name: "Gelin başı", duration: 180 },
  { audience: "women", category: "care", name: "Manikür", duration: 45 },
  { audience: "women", category: "care", name: "Pedikür", duration: 50 },
  {
    audience: "women",
    category: "care",
    name: "Tırnak tasarımı",
    duration: 60,
  },
  {
    audience: "women",
    category: "care",
    name: "Lazer epilasyon",
    duration: 30,
  },
  { audience: "women", category: "care", name: "Cilt bakımı", duration: 60 },
] as const;

function joinAddressParts(parts: (string | null | undefined)[]) {
  return [
    ...new Set(
      parts
        .map((part) => part?.trim())
        .filter((part): part is string => Boolean(part)),
    ),
  ].join(", ");
}

type ZodIssue = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getZodIssues(text: string): ZodIssue[] {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  const candidates = [text];
  if (start >= 0 && end > start) {
    candidates.push(text.slice(start, end + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (Array.isArray(parsed)) {
        const issues = parsed.filter(isRecord);
        if (issues.some((issue) => typeof issue.code === "string")) {
          return issues;
        }
      }
      if (isRecord(parsed)) {
        if (Array.isArray(parsed.issues)) {
          const issues = parsed.issues.filter(isRecord);
          if (issues.some((issue) => typeof issue.code === "string")) {
            return issues;
          }
        }
        if (typeof parsed.code === "string") {
          return [parsed];
        }
      }
    } catch {
      continue;
    }
  }

  return [];
}

function zodFieldLabel(issue: ZodIssue) {
  const path = Array.isArray(issue.path) ? issue.path : [];
  const field = path
    .slice()
    .reverse()
    .find((part) => typeof part === "string");
  const minimum = issue.minimum;

  switch (field) {
    case "name":
      return minimum === 2 ? "Salon adı" : "Ad soyad";
    case "address":
      return "Açık adres";
    case "description":
      return "Salon açıklaması";
    case "phone":
      return "Telefon numarası";
    case "email":
      return "E-posta adresi";
    case "priceKurus":
      return "Fiyat";
    case "durationMinutes":
      return "Hizmet süresi";
    case "weekday":
      return "Çalışma günü";
    case "opensAt":
      return "Açılış saati";
    case "closesAt":
      return "Kapanış saati";
    case "slotMinutes":
      return "Randevu aralığı";
    case "date":
      return "Randevu tarihi";
    case "body":
      return "Mesaj";
    default:
      return "Bu alan";
  }
}

function zodIssueMessage(issue: ZodIssue) {
  const code = typeof issue.code === "string" ? issue.code : "";
  const field = zodFieldLabel(issue);
  const path = Array.isArray(issue.path) ? issue.path : [];
  const isString =
    issue.origin === "string" ||
    ["name", "address", "description", "phone", "email", "body"].some((key) =>
      path.includes(key),
    );

  if (code === "too_small" && typeof issue.minimum === "number") {
    return `${field} en az ${issue.minimum}${isString ? " karakter" : ""} olmalıdır`;
  }
  if (code === "too_big" && typeof issue.maximum === "number") {
    return `${field} en fazla ${issue.maximum}${isString ? " karakter" : ""} olabilir`;
  }
  if (code === "invalid_format" && issue.format === "email") {
    return "Geçerli bir e-posta adresi girin";
  }
  if (code === "invalid_type") {
    if (field === "Bu alan") return "Lütfen alanları uygun biçimde doldurun";
    return `${field} alanını uygun biçimde doldurun`;
  }
  if (code === "invalid_value") {
    return `${field} için geçerli bir seçenek seçin`;
  }

  return "Girdiğiniz bilgileri kontrol edin";
}

function friendlyErrorMessage(text: string) {
  const issues = getZodIssues(text);
  if (issues.length > 0) {
    return `Lütfen alanları eksiksiz doldurun: ${issues
      .map(zodIssueMessage)
      .join("; ")}.`;
  }

  const code = text.match(
    /\b(too_(?:small|big)|invalid_[a-z_]+|not_multiple_of|unrecognized_keys|custom)\b/i,
  )?.[1];
  if (!code) return text;

  switch (code.toLowerCase()) {
    case "too_small":
      return "Bazı alanlar eksik veya çok kısa. Lütfen zorunlu alanları tamamlayın.";
    case "too_big":
      return "Bazı alanlar izin verilenden uzun. Lütfen kısaltıp tekrar deneyin.";
    case "invalid_format":
      return "Girdiğiniz bilgilerden birinin biçimi geçersiz. Lütfen kontrol edin.";
    case "invalid_value":
    case "invalid_enum_value":
      return "Seçtiğiniz değer geçersiz. Lütfen geçerli bir seçenek belirleyin.";
    case "unrecognized_keys":
      return "Gönderilen bilgiler tanınamadı. Lütfen alanları kontrol edip tekrar deneyin.";
    case "custom":
      return "Girdiğiniz bilgiler doğrulanamadı. Lütfen kontrol edip tekrar deneyin.";
    default:
      return "Bazı alanlar eksik veya yanlış biçimde. Lütfen kontrol edip tekrar deneyin.";
  }
}

export default function HomeScreen() {
  const utils = trpc.useUtils();
  const me = trpc.auth.me.useQuery();
  const shopsQuery = trpc.marketplace.listShops.useQuery();
  const shops = (shopsQuery.data ?? []) as Shop[];
  const myShopsQuery = trpc.marketplace.myShops.useQuery(undefined, {
    enabled: !!me.data,
  });
  const myBarberQuery = trpc.marketplace.myBarber.useQuery(undefined, {
    enabled: me.data?.role === "staff",
  });
  const [page, setPage] = useState<Page>("Salonlar");
  const [loginModalVisible, setLoginModalVisible] = useState(false);
  const [loginForm, setLoginForm] = useState({
    name: "",
    email: "",
    phone: "",
    role: "user" as "user" | "barber" | "staff",
  });
  const [emailVerificationChallenge, setEmailVerificationChallenge] = useState<{
    email: string;
    deliveryMode: "sent" | "test";
  } | null>(null);
  const [emailVerificationCode, setEmailVerificationCode] = useState("");
  const [selectedAudience, setSelectedAudience] = useState<
    "men" | "women" | null
  >(null);
  const [categoryFilter, setCategoryFilter] = useState<
    "hair" | "beard" | "care" | null
  >(null);
  const [editingServiceId, setEditingServiceId] = useState<number | null>(null);
  const [selectedShopId, setSelectedShopId] = useState<number | null>(null);
  const [selectedServiceId, setSelectedServiceId] = useState<number | null>(
    null,
  );
  const [selectedBarberId, setSelectedBarberId] = useState<number | null>(null);
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const bookingPanelOffset = useRef<number | null>(null);
  const pendingBookingShopId = useRef<number | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [date, setDate] = useState(() =>
    new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
  );
  const [customService, setCustomService] = useState("");
  const [notice, setNotice] = useState("");
  const [noticeTone, setNoticeTone] = useState<"success" | "error">("success");
  const [bookingId, setBookingId] = useState<number | null>(null);
  const [shopForm, setShopForm] = useState({
    name: "",
    address: "",
    description: "",
    phone: "",
  });
  const [shopFormShopId, setShopFormShopId] = useState<number | null>(null);
  const [shopCoordinates, setShopCoordinates] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [userLocation, setUserLocation] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const userLocationAutoRequested = useRef(false);
  const [isLocationLoading, setIsLocationLoading] = useState(false);
  const locationAutoRequested = useRef(false);
  const [serviceForm, setServiceForm] = useState({
    audience: "women" as "men" | "women",
    category: "hair" as "hair" | "beard" | "care",
    name: "",
    price: "",
    duration: "30",
  });
  const [barberForm, setBarberForm] = useState({
    name: "",
    phone: "",
  });
  const [editingBarberId, setEditingBarberId] = useState<number | null>(null);
  const [managedBarberId, setManagedBarberId] = useState<number | null>(null);
  const [hourForm, setHourForm] = useState({
    weekday: "1",
    opensAt: "09:00",
    closesAt: "18:00",
    slotMinutes: "30",
  });
  const [hourFormContext, setHourFormContext] = useState<{
    shopId: number | null;
    weekday: string;
  } | null>(null);
  const [reply, setReply] = useState("");

  useEffect(() => {
    if (userLocationAutoRequested.current) return;
    userLocationAutoRequested.current = true;
    const requestUserLocation = async () => {
      try {
        const currentPermission =
          await Location.getForegroundPermissionsAsync();
        const permission =
          currentPermission.status === "granted"
            ? currentPermission
            : await Location.requestForegroundPermissionsAsync();
        if (permission.status !== "granted") return;
        const position = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        setUserLocation({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
      } catch (error) {
        console.warn(
          "[Location] Could not retrieve user location",
          error instanceof Error ? error.message : error,
        );
      }
    };
    void requestUserLocation();
  }, []);

  const selectedShop = useMemo(
    () =>
      (shopsQuery.data ?? []).find((shop) => shop.id === selectedShopId) as
        Shop | undefined,
    [shopsQuery.data, selectedShopId],
  );
  const ownShops = useMemo(() => myShopsQuery.data ?? [], [myShopsQuery.data]);
  const ownShop = useMemo(
    () =>
      (ownShops as Shop[]).find((shop) => shop.id === selectedShopId) ??
      (ownShops[0] as Shop | undefined),
    [ownShops, selectedShopId],
  );
  const shopFormForDisplay = useMemo(
    () =>
      ownShop && shopFormShopId !== ownShop.id
        ? {
            name: ownShop.name,
            address: ownShop.address,
            description: ownShop.description ?? "",
            phone: ownShop.phone ?? "",
          }
        : shopForm,
    [ownShop, shopForm, shopFormShopId],
  );
  const updateShopForm = useCallback(
    (field: keyof typeof shopForm, value: string) => {
      setShopForm({ ...shopFormForDisplay, [field]: value });
      setShopFormShopId(ownShop?.id ?? null);
    },
    [ownShop?.id, shopFormForDisplay],
  );
  const today = getIstanbulToday();
  const staffBarber = myBarberQuery.data;
  const managementShopId =
    me.data?.role === "staff"
      ? (staffBarber?.shopId ?? null)
      : (ownShop?.id ?? null);
  const locationCoordinates =
    shopCoordinates ??
    (ownShop
      ? { latitude: ownShop.latitude, longitude: ownShop.longitude }
      : null);
  const openShopManagement = () => {
    setShopCoordinates(null);
    setPage("Salon yönetimi");
  };
  const detailsShopId =
    page === "Salon yönetimi" ? managementShopId : selectedShopId;
  const details = trpc.marketplace.shopDetails.useQuery(
    { shopId: detailsShopId ?? 0 },
    { enabled: detailsShopId !== null },
  );
  const currentShopHours =
    ownShop && details.data?.shop.id === ownShop.id ? details.data.hours : [];
  const savedHourForm = currentShopHours.find(
    (hours) => hours.weekday === Number(hourForm.weekday),
  );
  const hourFormForDisplay =
    ownShop &&
    hourFormContext?.shopId === ownShop.id &&
    hourFormContext.weekday === hourForm.weekday
      ? hourForm
      : {
          ...hourForm,
          opensAt: savedHourForm?.opensAt ?? "09:00",
          closesAt: savedHourForm?.closesAt ?? "18:00",
          slotMinutes: String(savedHourForm?.slotMinutes ?? 30),
        };
  const scheduleBarbers = details.data?.barbers ?? [];
  const managedScheduleBarberId =
    me.data?.role === "staff"
      ? (staffBarber?.id ?? null)
      : (scheduleBarbers.find((barber) => barber.id === managedBarberId)?.id ??
        scheduleBarbers[0]?.id ??
        null);
  const visibleServices = (details.data?.services ?? []).filter(
    (service) =>
      (!selectedAudience || service.audience === selectedAudience) &&
      (!categoryFilter || service.category === categoryFilter),
  );
  const selectedShopBarbers = selectedShop?.barbers?.length
    ? selectedShop.barbers
    : (details.data?.barbers ?? []);
  const selectedBarberName = selectedShopBarbers.find(
    (barber) => barber.id === selectedBarberId,
  )?.name;
  const availableCategories =
    selectedAudience === "men"
      ? (["hair", "beard", "care"] as const)
      : (["hair", "care"] as const);
  const duration =
    details.data?.services.find((item) => item.id === selectedServiceId)
      ?.durationMinutes ?? 30;
  const customerBookings = trpc.marketplace.appointmentsForMe.useQuery(
    undefined,
    { enabled: !!me.data },
  );
  const hasPendingBooking =
    !!me.data &&
    !customerBookings.isFetching &&
    (customerBookings.data ?? []).some(
      (booking) => booking.status === "requested",
    );
  const isCheckingPendingBooking = !!me.data && customerBookings.isFetching;
  const availability = trpc.marketplace.availability.useQuery(
    {
      shopId: selectedShopId ?? 0,
      barberId: selectedBarberId ?? undefined,
      date,
      durationMinutes: duration,
    },
    {
      enabled:
        selectedShopId !== null &&
        selectedBarberId !== null &&
        page === "Salonlar" &&
        (!!selectedServiceId || !!customService.trim()) &&
        !hasPendingBooking &&
        !isCheckingPendingBooking,
    },
  );
  const shopBookings = trpc.marketplace.appointmentsForShop.useQuery(
    { shopId: managementShopId ?? 0 },
    {
      enabled:
        !!me.data &&
        (page === "Salon yönetimi" || page === "Mesajlar") &&
        managementShopId !== null,
    },
  );
  const barberBlockedSlots = trpc.marketplace.getBarberBlockedSlots.useQuery(
    {
      date: today,
      barberId:
        me.data?.role === "staff"
          ? undefined
          : (managedScheduleBarberId ?? undefined),
    },
    {
      enabled:
        me.data?.role === "staff"
          ? page === "Salon yönetimi" && !!staffBarber
          : page === "Salon yönetimi" && !!ownShop && !!managedScheduleBarberId,
    },
  );
  const messages = trpc.marketplace.listMessages.useQuery(
    { appointmentId: bookingId ?? 0 },
    { enabled: !!bookingId && page === "Mesajlar" },
  );
  const notifications = trpc.marketplace.myNotifications.useQuery(undefined, {
    enabled: !!me.data,
  });

  const createShop = trpc.marketplace.createShop.useMutation({
    onSuccess: async (shop) => {
      setNotice(
        "Salonun açıldı; şimdi hizmet ve çalışma saatlerini ekleyebilirsin.",
      );
      await Promise.all([
        utils.marketplace.listShops.invalidate(),
        utils.marketplace.myShops.invalidate(),
        utils.auth.me.invalidate(),
      ]);
      setSelectedShopId(shop?.id ?? null);
      setShopCoordinates(null);
      setPage("Salon yönetimi");
    },
    onError: (error) => show(error.message, "error"),
  });
  const saveBarber = trpc.marketplace.saveBarber.useMutation({
    onSuccess: async () => {
      setNotice(
        editingBarberId
          ? "Usta bilgileri güncellendi."
          : "Usta salon ekibine eklendi.",
      );
      setBarberForm({ name: "", phone: "" });
      setEditingBarberId(null);
      await Promise.all([
        utils.marketplace.shopDetails.invalidate(),
        utils.marketplace.listShops.invalidate(),
      ]);
    },
    onError: (error) => show(error.message, "error"),
  });
  const deleteBarber = trpc.marketplace.deleteBarber.useMutation({
    onSuccess: async () => {
      setNotice("Usta salon ekibinden kaldırıldı.");
      setSelectedBarberId(null);
      await Promise.all([
        utils.marketplace.shopDetails.invalidate(),
        utils.marketplace.listShops.invalidate(),
      ]);
    },
    onError: (error) => show(error.message, "error"),
  });
  const updateShop = trpc.marketplace.updateShop.useMutation({
    onSuccess: async () => {
      setNotice("Salon profili güncellendi.");
      await utils.marketplace.listShops.invalidate();
      await utils.marketplace.myShops.invalidate();
    },
    onError: (error) => show(error.message, "error"),
  });
  const saveService = trpc.marketplace.saveService.useMutation({
    onSuccess: async () => {
      setNotice("Hizmet ve fiyat bilgisi kaydedildi.");
      await utils.marketplace.shopDetails.invalidate();
      setEditingServiceId(null);
      setServiceForm((v) => ({ ...v, name: "", price: "" }));
    },
    onError: (error) => show(error.message, "error"),
  });
  const saveHours = trpc.marketplace.saveHours.useMutation({
    onSuccess: async () => {
      setNotice("Çalışma saatleri kaydedildi.");
      await utils.marketplace.shopDetails.invalidate();
    },
    onError: (error) => show(error.message, "error"),
  });
  const toggleBarberSlot = trpc.marketplace.toggleBarberSlot.useMutation({
    onSuccess: async ({ closed }) => {
      setNotice(closed ? "Saat mola için kapatıldı." : "Saat yeniden açıldı.");
      await Promise.all([
        utils.marketplace.getBarberBlockedSlots.invalidate(),
        utils.marketplace.availability.invalidate(),
      ]);
    },
    onError: (error) => show(error.message, "error"),
  });
  const createAppointment = trpc.marketplace.createAppointment.useMutation({
    onSuccess: async (booking) => {
      setNotice("Talebin iletildi. Yanıt gelince burada bildirim göreceksin.");
      setSelectedSlot(null);
      setCustomService("");
      const whatsAppUrl =
        booking?.whatsappPhone &&
        getWhatsAppUrl(
          booking.whatsappPhone,
          `Merhaba, ${booking.serviceName} için ${new Date(booking.startsAt).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" })} saatinde randevu talebi oluşturdum. Uygun olduğunuzda onaylayabilir misiniz?`,
        );
      if (whatsAppUrl) {
        void Linking.openURL(whatsAppUrl).catch((error: unknown) => {
          setNotice(
            error instanceof Error
              ? `WhatsApp açılamadı: ${error.message}`
              : "WhatsApp bağlantısı açılamadı.",
          );
          setNoticeTone("error");
        });
      } else {
        setNotice(
          "Talep uygulama içi bildirim olarak iletildi; telefon numarası kayıtlı değil.",
        );
      }
      await utils.marketplace.appointmentsForMe.invalidate();
      await utils.marketplace.myNotifications.invalidate();
    },
    onError: (error) => show(error.message, "error"),
  });
  const decide = trpc.marketplace.decideAppointment.useMutation({
    onSuccess: async () => {
      setNotice("Randevu yanıtın müşteriye iletildi.");
      await utils.marketplace.appointmentsForShop.invalidate();
      await utils.marketplace.myNotifications.invalidate();
    },
    onError: (error) => show(error.message, "error"),
  });
  const sendMessage = trpc.marketplace.sendMessage.useMutation({
    onSuccess: async () => {
      setReply("");
      await utils.marketplace.listMessages.invalidate({
        appointmentId: bookingId ?? 0,
      });
    },
    onError: (error) => show(error.message, "error"),
  });
  const registerPush = trpc.marketplace.registerPushToken.useMutation();
  const requestEmailVerification =
    trpc.auth.requestEmailVerification.useMutation();
  const verifyEmailCode = trpc.auth.verifyEmailCode.useMutation();
  const logout = trpc.auth.logout.useMutation();
  const checkMorningReminder =
    trpc.marketplace.checkMorningReminder.useMutation({
      onSuccess: async ({ sent }) => {
        if (!sent) return;
        show(
          "☀️ Günaydın! Bugünkü açık çalışma saatlerini kontrol edip düzenlemeyi unutma.",
        );
        await utils.marketplace.myNotifications.invalidate();
      },
      onError: (error) => show(error.message, "error"),
    });
  const { mutate: requestMorningReminder } = checkMorningReminder;

  useEffect(() => {
    if (
      (me.data?.role === "barber" || me.data?.role === "staff") &&
      (page === "Salonlar" || page === "Salon yönetimi")
    )
      requestMorningReminder();
  }, [me.data?.id, me.data?.role, page, requestMorningReminder]);

  const show = useCallback(
    (text: string, tone: "success" | "error" = "success") => {
      setNotice(tone === "error" ? friendlyErrorMessage(text) : text);
      setNoticeTone(tone);
    },
    [],
  );
  const signOut = async () => {
    await Auth.removeSessionToken();
    try {
      await logout.mutateAsync();
    } catch (error) {
      await Auth.clearUserInfo();
      await utils.auth.me.reset();
      show(
        error instanceof Error
          ? error.message
          : "Oturum kapatılamadı. Lütfen tekrar deneyin.",
        "error",
      );
      return;
    }
    await Auth.clearUserInfo();
    await utils.auth.me.reset();
    setSelectedBarberId(null);
    setSelectedServiceId(null);
    setSelectedSlot(null);
    setPage("Salonlar");
    show("Oturum kapatıldı.");
  };
  const requestCurrentLocation = useCallback(async () => {
    setIsLocationLoading(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        show(
          "Konum izni verilmedi. Salon adresini elle girebilirsin.",
          "error",
        );
        return;
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const coordinates = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };
      setShopCoordinates(coordinates);

      let address = "";
      let reverseGeocodeError: unknown;
      try {
        const [place] = await Location.reverseGeocodeAsync(coordinates);
        if (place) {
          const street = joinAddressParts([place.streetNumber, place.street]);
          address = joinAddressParts([
            street,
            place.district,
            place.subregion,
            place.city,
            place.region,
            place.postalCode,
            place.country,
          ]);
        }
      } catch (error) {
        reverseGeocodeError = error;
      }

      if (!address) {
        try {
          const reverseUrl = new URL("https://photon.komoot.io/reverse");
          reverseUrl.searchParams.set("lat", String(coordinates.latitude));
          reverseUrl.searchParams.set("lon", String(coordinates.longitude));
          const response = await fetch(reverseUrl.toString(), {
            headers: { "Accept-Language": "tr" },
          });
          if (!response.ok) {
            throw new Error(`Photon returned HTTP ${response.status}`);
          }
          const result = (await response.json()) as {
            features?: {
              properties?: {
                name?: string;
                street?: string;
                housenumber?: string;
                district?: string;
                city?: string;
                county?: string;
                state?: string;
                postcode?: string;
                country?: string;
              };
            }[];
          };
          const place = result.features?.[0]?.properties;
          if (place) {
            const street = joinAddressParts([
              place.housenumber,
              place.street ?? place.name,
            ]);
            address = joinAddressParts([
              street,
              place.district,
              place.city,
              place.county,
              place.state,
              place.postcode,
              place.country,
            ]);
          }
        } catch (error) {
          console.warn(
            "[Location] Reverse geocoding failed",
            reverseGeocodeError instanceof Error
              ? reverseGeocodeError.message
              : "Expo reverse geocoder returned no address",
            error instanceof Error ? error.message : "Photon unavailable",
          );
          show(
            "Konum alındı ancak adres otomatik bulunamadı. Açık adresi elle yazabilirsin.",
            "error",
          );
          return;
        }
      }

      if (address) {
        updateShopForm("address", address);
        show("Mevcut konum ve açık adres alındı.");
      } else {
        show(
          "Konum alındı ancak adres otomatik bulunamadı. Açık adresi elle yazabilirsin.",
          "error",
        );
      }
    } catch (error) {
      show(
        error instanceof Error
          ? `Konum alınamadı: ${error.message}`
          : "Konum alınamadı. Adresi elle girebilirsin.",
        "error",
      );
    } finally {
      setIsLocationLoading(false);
    }
  }, [show, updateShopForm]);
  const locationControls = (
    <>
      <TouchableOpacity
        accessibilityRole="button"
        disabled={isLocationLoading}
        onPress={() => void requestCurrentLocation()}
        style={[
          styles.locationButton,
          isLocationLoading && styles.locationButtonDisabled,
        ]}
      >
        <Text style={styles.locationButtonText}>
          {isLocationLoading ? "Konum alınıyor…" : "📍 Mevcut Konumumu Kullan"}
        </Text>
      </TouchableOpacity>
      <View style={styles.locationPreview}>
        <Text style={styles.locationCoordinates}>
          {locationCoordinates
            ? `Enlem: ${locationCoordinates.latitude.toFixed(5)} · Boylam: ${locationCoordinates.longitude.toFixed(5)}`
            : "Haritaya dokunarak salon konumunu seçin."}
        </Text>
        <ShopMap
          compact
          editable
          shops={[
            {
              id: -1,
              name: "Salon konumu",
              ...(locationCoordinates ??
                userLocation ?? {
                  latitude: 39,
                  longitude: 35.2,
                }),
            },
          ]}
          selectedId={-1}
          onSelect={() => {}}
          onCoordinatesChange={setShopCoordinates}
        />
      </View>
    </>
  );
  useEffect(() => {
    if (page !== "Salon yönetimi") {
      locationAutoRequested.current = false;
      return;
    }
    if (
      me.isLoading ||
      !me.data ||
      myShopsQuery.isLoading ||
      ownShops.length > 0 ||
      locationAutoRequested.current
    ) {
      return;
    }
    locationAutoRequested.current = true;
    void requestCurrentLocation();
  }, [
    page,
    me.isLoading,
    me.data,
    myShopsQuery.isLoading,
    ownShops.length,
    requestCurrentLocation,
  ]);
  const login = () => {
    setNotice("");
    if (me.data) {
      setLoginForm({
        name: me.data.name ?? "",
        email: me.data.email ?? "",
        phone: me.data.phone ?? "",
        role:
          me.data.role === "barber" || me.data.role === "staff"
            ? me.data.role
            : "user",
      });
    }
    setEmailVerificationChallenge(null);
    setEmailVerificationCode("");
    setLoginModalVisible(true);
  };
  const requestEmailCode = async () => {
    const name = loginForm.name.trim();
    const email = loginForm.email.trim();
    const phone = loginForm.phone.trim();
    if (
      name.length < 2 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      phone.replace(/\D/g, "").length < 10
    ) {
      show("Ad soyad, geçerli e-posta ve telefon numarası gir.", "error");
      return;
    }

    try {
      const challenge = await requestEmailVerification.mutateAsync({
        name,
        email,
        phone,
        role: loginForm.role,
      });
      setEmailVerificationChallenge({
        email: challenge.email,
        deliveryMode: challenge.deliveryMode,
      });
      setEmailVerificationCode("");
      if (challenge.deliveryMode === "sent") {
        show(`6 haneli doğrulama kodu ${challenge.email} adresine gönderildi.`);
      }
    } catch (error) {
      show(
        error instanceof Error
          ? error.message
          : "Doğrulama e-postası gönderilemedi. Lütfen tekrar dene.",
        "error",
      );
    }
  };
  const activateEmailVerifiedAccount = async () => {
    if (!emailVerificationChallenge || !/^\d{6}$/.test(emailVerificationCode)) {
      show("6 haneli doğrulama kodunu gir.", "error");
      return;
    }
    try {
      const result = await verifyEmailCode.mutateAsync({
        email: emailVerificationChallenge.email,
        code: emailVerificationCode,
      });
      await Auth.setSessionToken(result.token);
      await me.refetch({ throwOnError: true });
      setLoginModalVisible(false);
      setEmailVerificationChallenge(null);
      setEmailVerificationCode("");
      show(`Hoş geldin, ${result.user.name ?? loginForm.name.trim()}.`);
    } catch (error) {
      show(
        error instanceof Error
          ? error.message
          : "E-posta doğrulanamadı. Lütfen tekrar dene.",
        "error",
      );
    }
  };
  const registerNotifications = async () => {
    if (Platform.OS === "web") {
      show(
        "Web önizlemede cihaz push bildirimi yok; randevu içi bildirimler görünür.",
      );
      return;
    }
    if (Constants.executionEnvironment === "storeClient") {
      show(
        "Expo Go'da cihaz push bildirimi kullanılamıyor. Uygulama içi bildirimleri kullanabilirsin.",
      );
      return;
    }
    try {
      const Notifications = await import("expo-notifications");
      const current = await Notifications.getPermissionsAsync();
      const permissions = current.granted
        ? current
        : await Notifications.requestPermissionsAsync();
      if (!permissions.granted) {
        show(
          "Bildirim izni verilmedi. Randevu mesajlarını uygulamadaki Mesajlar alanında görebilirsin.",
        );
        return;
      }
      const projectId =
        Constants.easConfig?.projectId ??
        Constants.expoConfig?.extra?.eas?.projectId;
      const token = await Notifications.getExpoPushTokenAsync(
        projectId ? { projectId } : undefined,
      );
      await registerPush.mutateAsync({
        token: token.data,
        platform: Platform.OS === "ios" ? "ios" : "android",
      });
      show("Cihaz bildirimleri açıldı.");
    } catch (error) {
      show(
        error instanceof Error
          ? `Push bildirimi başlatılamadı: ${error.message}`
          : "Push bildirimi başlatılamadı. Uygulama içi bildirimleri kullanabilirsin.",
        "error",
      );
    }
  };

  const createSalon = () => {
    if (!me.data) {
      show("Önce hesabınla giriş yap.");
      void login();
      return;
    }
    if (!me.data.emailVerified && !me.data.phoneVerified) {
      login();
      show("Salon açmak için önce e-posta adresini doğrula.", "error");
      return;
    }
    const phone = shopFormForDisplay.phone.trim();
    if (phone.length < 10) {
      show("Telefon numarası en az 10 karakter olmalıdır.", "error");
      return;
    }
    createShop.mutate({
      name: shopFormForDisplay.name.trim(),
      address: shopFormForDisplay.address.trim(),
      description: shopFormForDisplay.description,
      phone,
      latitude: locationCoordinates?.latitude,
      longitude: locationCoordinates?.longitude,
    });
  };
  const updateSalon = (shopId: number) => {
    const phone = shopFormForDisplay.phone.trim();
    if (phone.length < 10) {
      show("Telefon numarası en az 10 karakter olmalıdır.", "error");
      return;
    }
    updateShop.mutate({
      shopId,
      name: shopFormForDisplay.name.trim(),
      address: shopFormForDisplay.address.trim(),
      description: shopFormForDisplay.description,
      phone,
      latitude: locationCoordinates?.latitude,
      longitude: locationCoordinates?.longitude,
    });
  };

  const submitBooking = () => {
    if (!me.data) {
      show("Randevu isteği göndermek için giriş yap.");
      void login();
      return;
    }
    if (!me.data.emailVerified && !me.data.phoneVerified) {
      login();
      show("Randevu almak için önce e-posta adresini doğrula.", "error");
      return;
    }
    if (hasPendingBooking || isCheckingPendingBooking) {
      show(
        hasPendingBooking
          ? "Onay bekleyen mevcut bir randevu talebiniz sonuçlanmadan yeni randevu alamazsınız."
          : "Bekleyen randevu durumunuz kontrol ediliyor. Lütfen tekrar deneyin.",
        "error",
      );
      return;
    }
    if (
      !selectedShopId ||
      !selectedSlot ||
      selectedBarberId === null ||
      (!selectedServiceId && !customService.trim())
    ) {
      show("Hizmet ve boş saat seç.");
      return;
    }
    const startsAt = new Date(`${date}T${selectedSlot}:00+03:00`).toISOString();
    createAppointment.mutate({
      shopId: selectedShopId,
      serviceId: selectedServiceId ?? undefined,
      barberId: selectedBarberId ?? undefined,
      customService: customService || undefined,
      startsAt,
    });
  };

  const selectShopForBooking = (shopId: number) => {
    setSelectedShopId(shopId);
    setSelectedServiceId(null);
    setSelectedBarberId(null);
    setSelectedSlot(null);
    setCustomService("");
  };
  const selectBarberForBooking = (
    shopId: number,
    barber: Pick<ShopBarber, "id" | "name">,
  ) => {
    if (selectedShopId !== shopId) {
      setSelectedServiceId(null);
      setSelectedSlot(null);
      setCustomService("");
    }
    setSelectedShopId(shopId);
    setSelectedBarberId(barber.id);
    pendingBookingShopId.current = shopId;
    const panelOffset = bookingPanelOffset.current;
    if (panelOffset !== null) {
      pendingBookingShopId.current = null;
      requestAnimationFrame(() =>
        scrollViewRef.current?.scrollTo({
          y: Math.max(0, panelOffset - 12),
          animated: true,
        }),
      );
    }
  };

  const openDirections = (shop: Shop) => {
    void Linking.openURL(
      `https://www.google.com/maps/dir/?api=1&destination=${shop.latitude},${shop.longitude}`,
    );
  };

  const openWhatsApp = (phone: string, message: string) => {
    const url = getWhatsAppUrl(phone, message);
    if (!url) {
      show("Geçerli telefon numarası bulunamadı.", "error");
      return;
    }
    void Linking.openURL(url).catch((error: unknown) =>
      show(
        error instanceof Error
          ? `WhatsApp açılamadı: ${error.message}`
          : "WhatsApp bağlantısı açılamadı.",
        "error",
      ),
    );
  };
  const appointmentRequestPanel = (
    <View>
      <Text style={styles.subheading}>Randevu talepleri</Text>
      {(shopBookings.data ?? []).length === 0 && (
        <Text style={styles.muted}>Henüz randevu talebi yok.</Text>
      )}
      {(shopBookings.data ?? []).map((booking) => {
        const appointmentTime = new Date(booking.startsAt).toLocaleString(
          "tr-TR",
          { dateStyle: "short", timeStyle: "short" },
        );
        const whatsappMessage =
          booking.status === "accepted"
            ? `Merhaba, ${booking.serviceName} için ${appointmentTime} tarihli randevu talebiniz onaylandı.${booking.barberName ? ` Ustanız: ${booking.barberName}.` : ""}`
            : booking.status === "rejected"
              ? `Merhaba, ${booking.serviceName} için ${appointmentTime} tarihli randevu talebiniz bu saat için uygun olmadığı için reddedildi. Size uygun alternatif saatleri bize yazabilirsiniz.`
              : `Merhaba, randevu talebiniz (#${booking.id}) hakkında sizinle iletişime geçiyorum.`;
        return (
          <View key={booking.id} style={styles.panel}>
            <View style={styles.appointmentHeader}>
              <Text style={styles.serviceName}>{booking.serviceName}</Text>
              <StatusChip status={booking.status} />
            </View>
            <Text style={styles.muted}>
              {booking.barberName ? `Usta: ${booking.barberName} · ` : ""}
              {appointmentTime}
            </Text>
            <Text style={styles.customerPhone}>
              {booking.customerPhone
                ? `Müşteri telefonu: ${booking.customerPhone}`
                : "Müşteri telefonu bulunamadı."}
            </Text>
            {booking.customerPhone &&
              (booking.status === "accepted" ||
                booking.status === "rejected") && (
                <TouchableOpacity
                  accessibilityRole="button"
                  style={styles.whatsAppButton}
                  onPress={() =>
                    openWhatsApp(booking.customerPhone ?? "", whatsappMessage)
                  }
                >
                  <Text style={styles.whatsAppButtonText}>
                    WhatsApp ile Bilgilendir (wa.me)
                  </Text>
                </TouchableOpacity>
              )}
            {booking.status === "requested" && (
              <>
                {!!booking.customerPhone && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={styles.whatsAppButton}
                    onPress={() =>
                      openWhatsApp(booking.customerPhone ?? "", whatsappMessage)
                    }
                  >
                    <Text style={styles.whatsAppButtonText}>
                      WhatsApp ile Mesaj Gönder (wa.me)
                    </Text>
                  </TouchableOpacity>
                )}
                <TextInput
                  value={reply}
                  onChangeText={setReply}
                  placeholder="Red sebebi veya alternatif saat (isteğe bağlı)"
                  placeholderTextColor="#8C9187"
                  multiline
                  style={styles.input}
                />
                <View style={styles.inline}>
                  <Button
                    title="Kabul et"
                    onPress={() =>
                      decide.mutate({
                        appointmentId: booking.id,
                        decision: "accepted",
                        message: "Randevunuz onaylandı.",
                      })
                    }
                  />
                  <Button
                    title="Reddet ve mesaj yaz"
                    secondary
                    onPress={() =>
                      decide.mutate({
                        appointmentId: booking.id,
                        decision: "rejected",
                        message:
                          reply ||
                          "Bu saat uygun değil. Mesaj kutusundan alternatif saat belirleyebiliriz.",
                      })
                    }
                  />
                </View>
              </>
            )}
          </View>
        );
      })}
    </View>
  );

  return (
    <ScreenContainer style={styles.screen}>
      <ScrollView
        ref={scrollViewRef}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={styles.brandBlock}>
            <Text style={styles.kicker}>KUAFÖRÜN CEPTE</Text>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity
              style={styles.account}
              onPress={() =>
                me.data
                  ? (openShopManagement(), myShopsQuery.refetch())
                  : void login()
              }
            >
              <Text style={styles.accountText}>
                {me.data?.name?.split(" ")[0] ?? "Giriş yap"}
              </Text>
            </TouchableOpacity>
            {me.data && (
              <TouchableOpacity
                accessibilityRole="button"
                disabled={logout.isPending}
                style={styles.logoutCompact}
                onPress={() => void signOut()}
              >
                <Text style={styles.logoutCompactText}>
                  {logout.isPending ? "…" : "Çıkış"}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
        <View style={styles.hero}>
          <Text style={styles.heroEyebrow}>S I R A B E K L E M E</Text>
          <Text style={styles.heroTitle}>Saatini Seç / Randevunu Al</Text>
        </View>
        <View style={styles.panel}>
          <View style={styles.audienceChoices}>
            <TouchableOpacity
              style={[
                styles.audienceButton,
                styles.audienceMen,
                selectedAudience === "men" && styles.audienceMenSelected,
              ]}
              onPress={() => {
                setSelectedAudience("men");
                setCategoryFilter(null);
                setSelectedServiceId(null);
                setSelectedBarberId(null);
                setSelectedSlot(null);
              }}
            >
              <Text
                style={[
                  styles.audienceButtonText,
                  styles.audienceMenText,
                  selectedAudience === "men" &&
                    styles.audienceButtonTextSelected,
                ]}
              >
                BEYLER
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.audienceButton,
                styles.audienceWomen,
                selectedAudience === "women" && styles.audienceWomenSelected,
              ]}
              onPress={() => {
                setSelectedAudience("women");
                setCategoryFilter(null);
                setSelectedServiceId(null);
                setSelectedSlot(null);
              }}
            >
              <Text
                style={[
                  styles.audienceButtonText,
                  styles.audienceWomenText,
                  selectedAudience === "women" &&
                    styles.audienceButtonTextSelected,
                ]}
              >
                HANIMLAR
              </Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.muted}>
            {selectedAudience === "men"
              ? "Saç, sakal ve bakım"
              : selectedAudience === "women"
                ? "Saç ve bakım"
                : "Kategorini seç; salonlardaki uygun hizmetler filtrelensin."}
          </Text>
        </View>
        <View style={styles.nav}>
          {(
            ["Salonlar", "Randevular", "Mesajlar", "Salon yönetimi"] as Page[]
          ).map((item) => (
            <TouchableOpacity
              key={item}
              style={[styles.navItem, page === item && styles.navItemActive]}
              onPress={() => {
                setPage(item);
                if (item === "Salon yönetimi" && !me.data)
                  show("Salon yönetimi için giriş yapmalısın.");
              }}
            >
              <Text
                style={[styles.navText, page === item && styles.navTextActive]}
              >
                {item === "Salon yönetimi" ? "Salonum" : item}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        {!!notice && (
          <TouchableOpacity
            style={[
              styles.notice,
              noticeTone === "error"
                ? styles.noticeError
                : styles.noticeSuccess,
            ]}
            onPress={() => setNotice("")}
          >
            <Text
              style={[
                styles.noticeText,
                noticeTone === "error" && styles.noticeErrorText,
              ]}
            >
              {notice} ×
            </Text>
          </TouchableOpacity>
        )}
        {me.isError && (
          <Text style={styles.queryNotice}>
            Hesap bilgisi şu anda alınamıyor; salonları incelemeye devam
            edebilirsiniz.
          </Text>
        )}

        {page === "Salonlar" && (
          <>
            {shopsQuery.isLoading && (
              <Text style={styles.queryNotice}>Salonlar yükleniyor...</Text>
            )}
            {shopsQuery.isError && (
              <Text style={styles.queryNotice}>
                Salon bilgilerine şu anda ulaşılamıyor. Biraz sonra tekrar
                deneyin.
              </Text>
            )}
            <View style={styles.sectionHead}>
              <Text style={styles.heading}>Yakınındaki salonlar</Text>
              <TouchableOpacity
                onPress={() => {
                  openShopManagement();
                  if (!me.data) void login();
                }}
              >
                <Text style={styles.link}>Salonunu aç +</Text>
              </TouchableOpacity>
            </View>
            <ShopMap
              shops={shops}
              selectedId={selectedShopId}
              userLocation={userLocation}
              onSelect={(shop) => selectShopForBooking(shop.id)}
              onSelectBarber={(shop, barber) =>
                selectBarberForBooking(shop.id, barber)
              }
            />
            {!shopsQuery.isLoading &&
              !shopsQuery.isError &&
              shops.length === 0 && (
                <View style={styles.empty}>
                  <Text style={styles.emptyTitle}>İlk salonu sen ekle</Text>
                  <Text style={styles.muted}>
                    Giriş yapıp “Salonunu aç” ile işletme profilini
                    oluşturabilirsin.
                  </Text>
                  <Button
                    title="Salonunu aç"
                    onPress={() => {
                      openShopManagement();
                      if (!me.data) void login();
                    }}
                  />
                </View>
              )}
            {selectedShop && (
              <View
                style={styles.panel}
                onLayout={(event) => {
                  const panelOffset = event.nativeEvent.layout.y;
                  bookingPanelOffset.current = panelOffset;
                  if (pendingBookingShopId.current === selectedShop.id) {
                    pendingBookingShopId.current = null;
                    requestAnimationFrame(() =>
                      scrollViewRef.current?.scrollTo({
                        y: Math.max(0, panelOffset - 12),
                        animated: true,
                      }),
                    );
                  }
                }}
              >
                <Text style={styles.heading}>{selectedShop.name}</Text>
                <Text style={styles.muted}>{selectedShop.address}</Text>
                <BarberTags
                  barbers={selectedShopBarbers}
                  onSelectBarber={(barber) =>
                    selectBarberForBooking(selectedShop.id, barber)
                  }
                />
                {details.data && selectedShopBarbers.length === 0 && (
                  <Text style={styles.muted}>
                    Bu salonda henüz usta bulunmuyor.
                  </Text>
                )}
                {selectedBarberId !== null && (
                  <>
                    {!!selectedBarberName && (
                      <Text style={styles.selectedBarberNotice}>
                        Seçilen Usta: {selectedBarberName}
                      </Text>
                    )}
                    {isCheckingPendingBooking && (
                      <Text style={styles.pendingBookingNotice}>
                        Bekleyen randevu durumunuz kontrol ediliyor…
                      </Text>
                    )}
                    {hasPendingBooking && (
                      <Text style={styles.pendingBookingNotice}>
                        Onay bekleyen mevcut bir randevu talebiniz sonuçlanmadan
                        yeni randevu alamazsınız.
                      </Text>
                    )}
                    {!!selectedShop.description && (
                      <Text style={styles.description}>
                        {selectedShop.description}
                      </Text>
                    )}
                    <TouchableOpacity
                      style={styles.secondaryButton}
                      onPress={() => openDirections(selectedShop)}
                    >
                      <Text style={styles.secondaryText}>
                        Google Maps&apos;te yol tarifi ↗
                      </Text>
                    </TouchableOpacity>
                    <Text style={styles.subheading}>
                      Hizmet ve fiyat listesi
                    </Text>
                    {selectedAudience && (
                      <View style={styles.inline}>
                        {availableCategories.map((category) => (
                          <Choice
                            key={category}
                            label={
                              category === "hair"
                                ? "Saç"
                                : category === "beard"
                                  ? "Sakal"
                                  : "Bakım"
                            }
                            selected={categoryFilter === category}
                            onPress={() => {
                              setCategoryFilter(category);
                              setSelectedServiceId(null);
                              setSelectedSlot(null);
                            }}
                          />
                        ))}
                      </View>
                    )}
                    {visibleServices.map((service) => (
                      <TouchableOpacity
                        key={service.id}
                        style={[
                          styles.service,
                          selectedServiceId === service.id &&
                            styles.serviceActive,
                        ]}
                        onPress={() => {
                          setSelectedServiceId(service.id);
                          setCustomService("");
                          setSelectedSlot(null);
                        }}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.serviceName}>{service.name}</Text>
                          <Text style={styles.muted}>
                            {service.durationMinutes} dk
                          </Text>
                        </View>
                        <Text style={styles.price}>
                          {(service.priceKurus / 100).toLocaleString("tr-TR")} ₺
                        </Text>
                        <Text style={styles.plus}>
                          {selectedServiceId === service.id ? "✓" : "+"}
                        </Text>
                      </TouchableOpacity>
                    ))}
                    {(selectedServiceId || customService.trim()) && (
                      <>
                        <Text style={styles.subheading}>Gün ve uygun saat</Text>
                        <TextInput
                          value={date}
                          onChangeText={(v) => {
                            setDate(v);
                            setSelectedSlot(null);
                          }}
                          placeholder="Tarih (YYYY-AA-GG)"
                          placeholderTextColor="#8C9187"
                          style={styles.input}
                        />
                        <View style={styles.slotWrap}>
                          {(availability.data ?? []).map((slot) => (
                            <TouchableOpacity
                              key={slot.time}
                              disabled={
                                !slot.available ||
                                hasPendingBooking ||
                                isCheckingPendingBooking
                              }
                              onPress={() => {
                                if (
                                  !hasPendingBooking &&
                                  !isCheckingPendingBooking
                                )
                                  setSelectedSlot(slot.time);
                              }}
                              style={[
                                styles.slot,
                                (!slot.available ||
                                  hasPendingBooking ||
                                  isCheckingPendingBooking) &&
                                  styles.slotBusy,
                                selectedSlot === slot.time &&
                                  !hasPendingBooking &&
                                  !isCheckingPendingBooking &&
                                  styles.slotSelected,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.slotText,
                                  (!slot.available ||
                                    hasPendingBooking ||
                                    isCheckingPendingBooking) &&
                                    styles.slotTextBusy,
                                  selectedSlot === slot.time &&
                                    !hasPendingBooking &&
                                    !isCheckingPendingBooking &&
                                    styles.slotTextSelected,
                                ]}
                              >
                                {slot.time}
                                {!slot.available
                                  ? slot.blocked
                                    ? " · Kapalı"
                                    : " · Dolu"
                                  : ""}
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                        <Text style={styles.muted}>
                          Talep kuaför onaylayana kadar kesinleşmez.
                        </Text>
                      </>
                    )}
                    <Text style={styles.subheading}>
                      Listede olmayan hizmet
                    </Text>
                    <TextInput
                      value={customService}
                      onChangeText={(value) => {
                        setCustomService(value);
                        if (value) setSelectedServiceId(null);
                        setSelectedSlot(null);
                      }}
                      placeholder="İstediğiniz özel hizmeti yazın"
                      placeholderTextColor="#8C9187"
                      style={styles.input}
                    />
                    {selectedSlot &&
                      (selectedServiceId || customService.trim()) &&
                      !hasPendingBooking &&
                      !isCheckingPendingBooking && (
                        <Button
                          title={
                            createAppointment.isPending
                              ? "Gönderiliyor…"
                              : "Randevu talebi gönder"
                          }
                          onPress={submitBooking}
                        />
                      )}
                  </>
                )}
              </View>
            )}
          </>
        )}

        {page === "Randevular" && (
          <>
            <View style={styles.membershipCard}>
              <Text style={styles.membershipEyebrow}>ÜYELİK ÖZETİ</Text>
              <Text style={styles.membershipTitle}>Üyelik ve Kalan Haklar</Text>
              <View style={styles.membershipDetails}>
                <View>
                  <Text style={styles.membershipLabel}>Aktif Plan</Text>
                  <Text style={styles.membershipPlan}>Standart Üyelik</Text>
                </View>
                <View style={styles.membershipQuota}>
                  <Text style={styles.membershipLabel}>Kalan Hizmet Hakkı</Text>
                  <Text style={styles.membershipCount}>3/5</Text>
                </View>
              </View>
              <Text style={styles.membershipNote}>
                İlk sürümde ödeme entegrasyonu bulunmuyor.
              </Text>
            </View>
            <SectionTitle
              title="Randevularım"
              subtitle="Talep, onay ve salon yanıtları"
            />
            {!me.data ? (
              <LoginCard onPress={login} />
            ) : (
              (customerBookings.data ?? []).map((booking) => (
                <View key={booking.id} style={styles.panel}>
                  <TouchableOpacity
                    style={styles.appointment}
                    onPress={() => {
                      setBookingId(booking.id);
                      setPage("Mesajlar");
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.serviceName}>
                        {booking.serviceName}
                      </Text>
                      <Text style={styles.muted}>{booking.shopName}</Text>
                      {!!booking.barberName && (
                        <Text style={styles.muted}>
                          Usta: {booking.barberName}
                        </Text>
                      )}
                      <Text style={styles.muted}>
                        {new Date(booking.startsAt).toLocaleString("tr-TR", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </Text>
                    </View>
                    <StatusChip status={booking.status} />
                  </TouchableOpacity>
                  {booking.status === "accepted" &&
                    (booking.whatsappPhone || booking.shopPhone) && (
                      <TouchableOpacity
                        accessibilityRole="button"
                        style={styles.whatsAppButton}
                        onPress={() =>
                          openWhatsApp(
                            booking.whatsappPhone || booking.shopPhone || "",
                            `Merhaba ${booking.shopName}, ${booking.serviceName} için ${new Date(booking.startsAt).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" })} tarihli onaylı randevum hakkında yazıyorum.`,
                          )
                        }
                      >
                        <Text style={styles.whatsAppButtonText}>
                          Salona WhatsApp&apos;tan Yaz (wa.me)
                        </Text>
                      </TouchableOpacity>
                    )}
                </View>
              ))
            )}
          </>
        )}

        {page === "Mesajlar" && (
          <>
            <SectionTitle
              title="Mesaj kutusu"
              subtitle="Randevu yanıtları ve salonla yazışmalar"
            />
            {!me.data ? (
              <LoginCard onPress={login} />
            ) : (
              <>
                {(customerBookings.data ?? []).map((booking) => (
                  <TouchableOpacity
                    key={`customer-${booking.id}`}
                    onPress={() => setBookingId(booking.id)}
                    style={[
                      styles.appointment,
                      bookingId === booking.id && styles.shopCardActive,
                    ]}
                  >
                    <Text style={styles.serviceName}>
                      {booking.serviceName}
                    </Text>
                    <Text style={styles.muted}> #{booking.id}</Text>
                  </TouchableOpacity>
                ))}
                {(shopBookings.data ?? []).map((booking) => (
                  <TouchableOpacity
                    key={`shop-${booking.id}`}
                    onPress={() => setBookingId(booking.id)}
                    style={[
                      styles.appointment,
                      bookingId === booking.id && styles.shopCardActive,
                    ]}
                  >
                    <Text style={styles.serviceName}>
                      Salon · {booking.serviceName}
                    </Text>
                    <Text style={styles.muted}>
                      {new Date(booking.startsAt).toLocaleString("tr-TR", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </Text>
                  </TouchableOpacity>
                ))}
                {bookingId && (
                  <>
                    <View style={styles.messageList}>
                      {(messages.data ?? []).map((msg) => (
                        <View
                          key={msg.id}
                          style={[
                            styles.messageBubble,
                            msg.senderId === (me.data?.id ?? -1) &&
                              styles.myBubble,
                          ]}
                        >
                          <Text style={styles.messageText}>{msg.body}</Text>
                          <Text style={styles.messageTime}>
                            {new Date(msg.createdAt).toLocaleString("tr-TR", {
                              dateStyle: "short",
                              timeStyle: "short",
                            })}
                          </Text>
                        </View>
                      ))}
                    </View>
                    <View style={styles.sendRow}>
                      <TextInput
                        value={reply}
                        onChangeText={setReply}
                        placeholder="Mesajınızı yazın"
                        placeholderTextColor="#8C9187"
                        style={[styles.input, { flex: 1 }]}
                      />
                      <TouchableOpacity
                        style={styles.sendButton}
                        onPress={() =>
                          reply.trim() &&
                          sendMessage.mutate({
                            appointmentId: bookingId,
                            body: reply.trim(),
                          })
                        }
                      >
                        <Text style={styles.sendText}>Gönder</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                )}
                {(notifications.data ?? []).slice(0, 5).map((item) => (
                  <View key={item.id} style={styles.notification}>
                    <Text style={styles.serviceName}>{item.title}</Text>
                    <Text style={styles.muted}>{item.body}</Text>
                  </View>
                ))}
                <Button
                  title="Cihaz push bildirimlerini aç"
                  onPress={() => void registerNotifications()}
                />
              </>
            )}
          </>
        )}

        {page === "Salon yönetimi" && (
          <>
            {me.data && (
              <TouchableOpacity
                accessibilityRole="button"
                disabled={logout.isPending}
                style={styles.logoutSettingsButton}
                onPress={() => void signOut()}
              >
                <Text style={styles.logoutSettingsText}>
                  {logout.isPending
                    ? "Oturum kapatılıyor…"
                    : "Hesaptan Çıkış Yap (Oturumu Sıfırla)"}
                </Text>
              </TouchableOpacity>
            )}
            <SectionTitle
              title={
                ownShop
                  ? "Salon yönetimi"
                  : me.data?.role === "staff"
                    ? "Usta paneli"
                    : "Kendi salonunu aç"
              }
              subtitle={
                me.data?.role === "staff"
                  ? "Kendi açık saatlerini ve randevu taleplerini yönet"
                  : "Salonunu, fiyatlarını ve randevularını tek yerden yönet"
              }
            />
            {!me.data ? (
              <LoginCard onPress={login} />
            ) : (
              <>
                {(ownShops as Shop[]).length > 0 && (
                  <View style={styles.panel}>
                    <Text style={styles.subheading}>Salonların</Text>
                    {(ownShops as Shop[]).map((shop) => (
                      <TouchableOpacity
                        key={shop.id}
                        onPress={() => {
                          setShopCoordinates(null);
                          setSelectedShopId(shop.id);
                        }}
                        style={styles.appointment}
                      >
                        <Text style={styles.serviceName}>{shop.name}</Text>
                        <Text style={styles.arrow}>›</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
                {me.data.role === "staff" &&
                  (staffBarber ? (
                    <>
                      <BarberScheduleEditor
                        barbers={[
                          {
                            id: staffBarber.id,
                            name: staffBarber.name,
                            title: staffBarber.title,
                          },
                        ]}
                        selectedBarberId={staffBarber.id}
                        onSelectBarber={setManagedBarberId}
                        date={today}
                        hours={details.data?.hours.find(
                          (hours) =>
                            hours.weekday === getIstanbulWeekday(today),
                        )}
                        blockedSlots={barberBlockedSlots.data ?? []}
                        loading={barberBlockedSlots.isLoading}
                        error={barberBlockedSlots.isError}
                        pending={toggleBarberSlot.isPending}
                        onToggle={(time) =>
                          toggleBarberSlot.mutate({
                            date: today,
                            time,
                            reason: "Mola",
                          })
                        }
                      />
                      {appointmentRequestPanel}
                    </>
                  ) : (
                    <View style={styles.panel}>
                      <Text style={styles.subheading}>
                        Usta hesabı eşleştirme
                      </Text>
                      <Text style={styles.muted}>
                        Bu hesap henüz bir salon ustasıyla eşleştirilmedi. Salon
                        sahibinizden doğrulanmış telefon numaranızı ekip
                        kaydınıza eklemesini isteyin.
                      </Text>
                    </View>
                  ))}
                {me.data.role !== "staff" && !ownShop && (
                  <View style={styles.panel}>
                    <Text style={styles.subheading}>İşletme profili</Text>
                    <TextInput
                      value={shopFormForDisplay.name}
                      onChangeText={(name) => updateShopForm("name", name)}
                      placeholder="Salon adı"
                      placeholderTextColor="#8C9187"
                      style={styles.input}
                    />
                    {locationControls}
                    <TextInput
                      value={shopFormForDisplay.address}
                      onChangeText={(address) =>
                        updateShopForm("address", address)
                      }
                      placeholder="Açık adres (il, ilçe, mahalle)"
                      placeholderTextColor="#8C9187"
                      style={styles.input}
                    />
                    <TextInput
                      value={shopFormForDisplay.description}
                      onChangeText={(description) =>
                        updateShopForm("description", description)
                      }
                      placeholder="Salon açıklaması"
                      placeholderTextColor="#8C9187"
                      multiline
                      style={[styles.input, styles.multiline]}
                    />
                    <TextInput
                      value={shopFormForDisplay.phone}
                      onChangeText={(phone) => updateShopForm("phone", phone)}
                      placeholder="Telefon numarası (zorunlu, 05XX XXX XX XX)"
                      placeholderTextColor="#8C9187"
                      style={styles.input}
                    />
                    <Text style={styles.muted}>
                      Adres haritada aranıp salon konumuna dönüştürülür;
                      koordinat girmen gerekmez.
                    </Text>
                    <Button
                      title={
                        createShop.isPending
                          ? "Oluşturuluyor…"
                          : "Salonumu oluştur"
                      }
                      onPress={createSalon}
                    />
                  </View>
                )}
                {ownShop && (
                  <>
                    <View style={styles.panel}>
                      <Text style={styles.heading}>{ownShop.name}</Text>
                      <Text style={styles.muted}>{ownShop.address}</Text>
                      <Text style={styles.subheading}>
                        Salon profilini düzenle
                      </Text>
                      <TextInput
                        value={shopFormForDisplay.name}
                        onChangeText={(name) => updateShopForm("name", name)}
                        placeholder="Salon adı"
                        placeholderTextColor="#8C9187"
                        style={styles.input}
                      />
                      {locationControls}
                      <TextInput
                        value={shopFormForDisplay.address}
                        onChangeText={(address) =>
                          updateShopForm("address", address)
                        }
                        placeholder="Açık adres (il, ilçe, mahalle)"
                        placeholderTextColor="#8C9187"
                        style={styles.input}
                      />
                      <TextInput
                        value={shopFormForDisplay.description}
                        onChangeText={(description) =>
                          updateShopForm("description", description)
                        }
                        placeholder="Salon açıklaması"
                        placeholderTextColor="#8C9187"
                        multiline
                        style={[styles.input, styles.multiline]}
                      />
                      <TextInput
                        value={shopFormForDisplay.phone}
                        onChangeText={(phone) => updateShopForm("phone", phone)}
                        placeholder="Telefon numarası (zorunlu)"
                        placeholderTextColor="#8C9187"
                        style={styles.input}
                      />
                      <Button
                        title={
                          updateShop.isPending
                            ? "Kaydediliyor…"
                            : "Profili güncelle"
                        }
                        onPress={() => updateSalon(ownShop.id)}
                      />
                      <Text style={styles.subheading}>
                        Hizmet ve fiyat ekle
                      </Text>
                      <View style={styles.inline}>
                        {(["women", "men"] as const).map((audience) => (
                          <Choice
                            key={audience}
                            label={audience === "men" ? "Beyler" : "Hanımlar"}
                            selected={serviceForm.audience === audience}
                            onPress={() => {
                              setEditingServiceId(null);
                              setServiceForm({
                                ...serviceForm,
                                audience,
                                category:
                                  audience === "women" &&
                                  serviceForm.category === "beard"
                                    ? "hair"
                                    : serviceForm.category,
                              });
                            }}
                          />
                        ))}
                      </View>
                      <View style={styles.inline}>
                        {(["hair", "beard", "care"] as const)
                          .filter(
                            (cat) =>
                              cat !== "beard" || serviceForm.audience === "men",
                          )
                          .map((category) => (
                            <Choice
                              key={category}
                              label={
                                category === "hair"
                                  ? "Saç"
                                  : category === "beard"
                                    ? "Sakal"
                                    : "Bakım"
                              }
                              selected={serviceForm.category === category}
                              onPress={() => {
                                setEditingServiceId(null);
                                setServiceForm({ ...serviceForm, category });
                              }}
                            />
                          ))}
                      </View>
                      <Text style={styles.muted}>
                        Örneklerden dokunarak ekleyebilir veya özel hizmet adı
                        yazabilirsin.
                      </Text>
                      <View style={styles.slotWrap}>
                        {SUGGESTIONS.filter(
                          (item) =>
                            item.audience === serviceForm.audience &&
                            item.category === serviceForm.category,
                        ).map((item) => (
                          <Choice
                            key={item.name}
                            label={item.name}
                            selected={false}
                            onPress={() =>
                              setServiceForm({
                                ...serviceForm,
                                name: item.name,
                                duration: String(item.duration),
                              })
                            }
                          />
                        ))}
                      </View>
                      <TextInput
                        value={serviceForm.name}
                        onChangeText={(name) =>
                          setServiceForm({ ...serviceForm, name })
                        }
                        placeholder="Hizmet adı"
                        placeholderTextColor="#8C9187"
                        style={styles.input}
                      />
                      <View style={styles.inline}>
                        <View style={[styles.inputWithSuffix, { flex: 1 }]}>
                          <TextInput
                            value={serviceForm.price}
                            onChangeText={(price) =>
                              setServiceForm({ ...serviceForm, price })
                            }
                            placeholder="Fiyat"
                            placeholderTextColor="#8C9187"
                            keyboardType="decimal-pad"
                            style={styles.suffixInput}
                          />
                          <Text style={styles.inputSuffix}>₺</Text>
                        </View>
                        <View style={[styles.inputWithSuffix, { flex: 1 }]}>
                          <TextInput
                            value={serviceForm.duration}
                            onChangeText={(duration) =>
                              setServiceForm({ ...serviceForm, duration })
                            }
                            placeholder="Süre"
                            placeholderTextColor="#8C9187"
                            keyboardType="number-pad"
                            style={styles.suffixInput}
                          />
                          <Text style={styles.inputSuffix}>dk.</Text>
                        </View>
                      </View>
                      <Button
                        title={
                          editingServiceId
                            ? "Hizmeti güncelle"
                            : "Hizmeti kaydet"
                        }
                        onPress={() =>
                          saveService.mutate({
                            shopId: ownShop.id,
                            serviceId: editingServiceId ?? undefined,
                            audience: serviceForm.audience,
                            category: serviceForm.category,
                            name: serviceForm.name,
                            priceKurus: Math.round(
                              Number(serviceForm.price.replace(",", ".")) * 100,
                            ),
                            durationMinutes: Number(serviceForm.duration),
                          })
                        }
                      />
                      {(details.data?.services ?? []).map((s) => (
                        <TouchableOpacity
                          key={s.id}
                          onPress={() => {
                            setEditingServiceId(s.id);
                            setServiceForm({
                              audience: s.audience,
                              category: s.category,
                              name: s.name,
                              price: String(s.priceKurus / 100),
                              duration: String(s.durationMinutes),
                            });
                          }}
                          style={styles.service}
                        >
                          <Text style={[styles.serviceName, { flex: 1 }]}>
                            {s.name}
                          </Text>
                          <Text style={styles.price}>
                            {(s.priceKurus / 100).toLocaleString("tr-TR")} ₺ ·
                            Düzenle
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    <View style={styles.panel}>
                      <Text style={styles.subheading}>
                        Salon içi ustalar / berberler
                      </Text>
                      <Text style={styles.muted}>
                        Ekibinizdeki ustaları müşteriler randevu sırasında
                        seçebilir.
                      </Text>
                      <TextInput
                        value={barberForm.name}
                        onChangeText={(name) =>
                          setBarberForm((current) => ({ ...current, name }))
                        }
                        placeholder="Usta adı soyadı"
                        placeholderTextColor="#8C9187"
                        style={styles.input}
                      />
                      <TextInput
                        value={barberForm.phone}
                        onChangeText={(phone) =>
                          setBarberForm((current) => ({ ...current, phone }))
                        }
                        placeholder="Usta Telefon Numarası (isteğe bağlı, 05XX...)"
                        placeholderTextColor="#8C9187"
                        keyboardType="phone-pad"
                        style={styles.input}
                      />
                      <Button
                        title={
                          saveBarber.isPending
                            ? "Kaydediliyor…"
                            : editingBarberId
                              ? "Usta bilgilerini güncelle"
                              : "Usta ekle"
                        }
                        onPress={() =>
                          saveBarber.mutate({
                            shopId: ownShop.id,
                            barberId: editingBarberId ?? undefined,
                            name: barberForm.name,
                            phone: barberForm.phone || undefined,
                          })
                        }
                      />
                      {(details.data?.barbers ?? []).map((barber) => (
                        <View key={barber.id} style={styles.appointment}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.serviceName}>
                              {barber.name}
                            </Text>
                            {!!barber.title && (
                              <Text style={styles.muted}>{barber.title}</Text>
                            )}
                          </View>
                          <TouchableOpacity
                            accessibilityRole="button"
                            onPress={() => {
                              setEditingBarberId(barber.id);
                              setBarberForm({
                                name: barber.name,
                                phone: barber.phone ?? "",
                              });
                            }}
                            style={styles.barberEditButton}
                          >
                            <Text style={styles.barberEditText}>
                              Düzenle / Eşleştir
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            accessibilityRole="button"
                            onPress={() =>
                              deleteBarber.mutate({
                                shopId: ownShop.id,
                                barberId: barber.id,
                              })
                            }
                            style={styles.barberDeleteButton}
                          >
                            <Text style={styles.barberDeleteText}>Sil</Text>
                          </TouchableOpacity>
                        </View>
                      ))}
                    </View>
                    <View style={styles.panel}>
                      <Text style={styles.subheading}>Çalışma saatleri</Text>
                      <View style={styles.slotWrap}>
                        {WEEKDAYS.map((day, index) => (
                          <Choice
                            key={day}
                            label={day.slice(0, 3)}
                            selected={hourForm.weekday === String(index)}
                            onPress={() => {
                              const weekday = String(index);
                              if (hourForm.weekday === weekday) return;
                              setHourForm({ ...hourForm, weekday });
                              setHourFormContext(null);
                            }}
                          />
                        ))}
                      </View>
                      <View style={styles.inline}>
                        <TextInput
                          value={hourFormForDisplay.opensAt}
                          onChangeText={(opensAt) => {
                            setHourForm({ ...hourFormForDisplay, opensAt });
                            setHourFormContext({
                              shopId: ownShop.id,
                              weekday: hourFormForDisplay.weekday,
                            });
                          }}
                          placeholder="Açılış saati (09:00)"
                          placeholderTextColor="#8C9187"
                          style={[styles.input, { flex: 1 }]}
                        />
                        <TextInput
                          value={hourFormForDisplay.closesAt}
                          onChangeText={(closesAt) => {
                            setHourForm({ ...hourFormForDisplay, closesAt });
                            setHourFormContext({
                              shopId: ownShop.id,
                              weekday: hourFormForDisplay.weekday,
                            });
                          }}
                          placeholder="Kapanış saati (18:00)"
                          placeholderTextColor="#8C9187"
                          style={[styles.input, { flex: 1 }]}
                        />
                      </View>
                      <TextInput
                        value={hourFormForDisplay.slotMinutes}
                        onChangeText={(slotMinutes) => {
                          setHourForm({
                            ...hourFormForDisplay,
                            slotMinutes,
                          });
                          setHourFormContext({
                            shopId: ownShop.id,
                            weekday: hourFormForDisplay.weekday,
                          });
                        }}
                        placeholder="Randevu aralığı (dakika, ör. 30)"
                        placeholderTextColor="#8C9187"
                        keyboardType="number-pad"
                        style={styles.input}
                      />
                      <Button
                        title="Saatleri kaydet"
                        onPress={() =>
                          saveHours.mutate({
                            shopId: ownShop.id,
                            weekday: Number(hourFormForDisplay.weekday),
                            opensAt: hourFormForDisplay.opensAt,
                            closesAt: hourFormForDisplay.closesAt,
                            slotMinutes: Number(hourFormForDisplay.slotMinutes),
                          })
                        }
                      />
                    </View>
                    <BarberScheduleEditor
                      barbers={scheduleBarbers}
                      selectedBarberId={managedScheduleBarberId}
                      onSelectBarber={setManagedBarberId}
                      date={today}
                      hours={details.data?.hours.find(
                        (hours) => hours.weekday === getIstanbulWeekday(today),
                      )}
                      blockedSlots={barberBlockedSlots.data ?? []}
                      loading={barberBlockedSlots.isLoading}
                      error={barberBlockedSlots.isError}
                      pending={toggleBarberSlot.isPending}
                      onToggle={(time) =>
                        managedScheduleBarberId &&
                        toggleBarberSlot.mutate({
                          date: today,
                          time,
                          barberId: managedScheduleBarberId,
                          reason: "Mola",
                        })
                      }
                    />
                    {appointmentRequestPanel}
                  </>
                )}
              </>
            )}
          </>
        )}
        {page === "Salon yönetimi" ? (
          <View style={styles.settingsFooter}>
            <Image
              source={require("../../assets/images/zozuq-logo.jpeg")}
              resizeMode="contain"
              style={styles.settingsFooterLogo}
              accessibilityLabel="zozuq.com logosu"
            />
            <Text style={styles.footer}>
              © 2026 zozuq.com · Tüm hakları saklıdır.
            </Text>
            <Text style={styles.mapAttribution}>
              © OpenStreetMap katkıda bulunanlar
            </Text>
          </View>
        ) : (
          <View style={styles.poweredFooter}>
            <Text style={styles.poweredText}>Powered by</Text>
            <Image
              source={require("../../assets/images/zozuq-logo.jpeg")}
              resizeMode="contain"
              style={styles.poweredLogo}
              accessibilityLabel="zozuq.com logosu"
            />
          </View>
        )}
      </ScrollView>
      <Modal
        visible={loginModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setLoginModalVisible(false)}
      >
        <View style={styles.loginModalBackdrop}>
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            style={styles.loginModalFrame}
          >
            <View style={styles.loginModalCard}>
              <View style={styles.loginModalHeader}>
                <View style={styles.loginModalTitleBlock}>
                  <Text style={styles.loginModalEyebrow}>
                    KUAFÖRÜM&apos;E KATIL
                  </Text>
                  <Text style={styles.loginModalTitle}>
                    {emailVerificationChallenge
                      ? "E-posta doğrulaması"
                      : "Hesabınla devam et"}
                  </Text>
                </View>
                <TouchableOpacity
                  accessibilityLabel="Giriş formunu kapat"
                  onPress={() => setLoginModalVisible(false)}
                  style={styles.loginModalClose}
                >
                  <Text style={styles.loginModalCloseText}>×</Text>
                </TouchableOpacity>
              </View>
              {!emailVerificationChallenge && (
                <Text style={styles.loginModalHint}>
                  Randevu almak veya salonunu yönetmek için bilgilerini gir.
                </Text>
              )}
              {!!notice && noticeTone === "error" && (
                <View style={[styles.notice, styles.noticeError]}>
                  <Text style={[styles.noticeText, styles.noticeErrorText]}>
                    {notice}
                  </Text>
                </View>
              )}
              {emailVerificationChallenge ? (
                <>
                  <Text style={styles.emailVerificationHint}>
                    {emailVerificationChallenge.deliveryMode === "test"
                      ? "Doğrulama kodu oluşturuldu (test modunda kod sunucu terminaline yazdırıldı)"
                      : `${emailVerificationChallenge.email} adresine gönderilen 6 haneli kodu girerek hesabınızı doğrulayın.`}
                  </Text>
                  <TextInput
                    autoComplete="one-time-code"
                    keyboardType="number-pad"
                    maxLength={6}
                    onChangeText={(value) =>
                      setEmailVerificationCode(
                        value.replace(/\D/g, "").slice(0, 6),
                      )
                    }
                    placeholder="6 haneli doğrulama kodu"
                    placeholderTextColor="#8C9187"
                    style={styles.input}
                    value={emailVerificationCode}
                  />
                  <TouchableOpacity
                    disabled={
                      verifyEmailCode.isPending ||
                      emailVerificationCode.length !== 6
                    }
                    onPress={() => void activateEmailVerifiedAccount()}
                    style={[
                      styles.button,
                      (verifyEmailCode.isPending ||
                        emailVerificationCode.length !== 6) &&
                        styles.loginSubmitDisabled,
                    ]}
                  >
                    <Text style={styles.buttonText}>
                      {verifyEmailCode.isPending
                        ? "Doğrulanıyor…"
                        : "Doğrula ve Giriş Yap"}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => {
                      setEmailVerificationChallenge(null);
                      setEmailVerificationCode("");
                    }}
                    style={styles.verificationBackButton}
                  >
                    <Text style={styles.link}>Bilgileri değiştir</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <TextInput
                    autoCapitalize="words"
                    autoComplete="name"
                    onChangeText={(name) =>
                      setLoginForm((current) => ({ ...current, name }))
                    }
                    placeholder="Ad Soyad"
                    placeholderTextColor="#8C9187"
                    style={styles.input}
                    value={loginForm.name}
                  />
                  <TextInput
                    autoCapitalize="none"
                    autoComplete="email"
                    keyboardType="email-address"
                    onChangeText={(email) =>
                      setLoginForm((current) => ({ ...current, email }))
                    }
                    placeholder="E-posta adresi"
                    placeholderTextColor="#8C9187"
                    style={styles.input}
                    value={loginForm.email}
                  />
                  <TextInput
                    autoComplete="tel"
                    keyboardType="phone-pad"
                    onChangeText={(phone) =>
                      setLoginForm((current) => ({ ...current, phone }))
                    }
                    placeholder="Zorunlu telefon numarası (05XX XXX XX XX)"
                    placeholderTextColor="#8C9187"
                    style={styles.input}
                    value={loginForm.phone}
                  />
                  <Text style={styles.loginRoleLabel}>Hesap türü</Text>
                  {(
                    [
                      ["user", "Müşteri"],
                      ["barber", "Salon Sahibi"],
                      ["staff", "Usta"],
                    ] as const
                  ).map(([role, label]) => (
                    <TouchableOpacity
                      key={role}
                      accessibilityRole="button"
                      accessibilityState={{ selected: loginForm.role === role }}
                      onPress={() =>
                        setLoginForm((current) => ({ ...current, role }))
                      }
                      style={[
                        styles.loginRoleOption,
                        loginForm.role === role &&
                          styles.loginRoleOptionSelected,
                      ]}
                    >
                      <Text
                        style={[
                          styles.loginRoleText,
                          loginForm.role === role &&
                            styles.loginRoleTextSelected,
                        ]}
                      >
                        {label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity
                    disabled={requestEmailVerification.isPending}
                    onPress={() => void requestEmailCode()}
                    style={[
                      styles.button,
                      requestEmailVerification.isPending &&
                        styles.loginSubmitDisabled,
                    ]}
                  >
                    <Text style={styles.buttonText}>
                      {requestEmailVerification.isPending
                        ? "E-posta gönderiliyor…"
                        : "E-postama Doğrulama Kodu Gönder"}
                    </Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

function SectionTitle({
  title,
  subtitle,
}: {
  title: string;
  subtitle: string;
}) {
  return (
    <View style={styles.sectionTitle}>
      <Text style={styles.heading}>{title}</Text>
      <Text style={styles.muted}>{subtitle}</Text>
    </View>
  );
}
function Button({
  title,
  onPress,
  secondary = false,
}: {
  title: string;
  onPress: () => void;
  secondary?: boolean;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={[styles.button, secondary && styles.buttonSecondary]}
    >
      <Text
        style={[styles.buttonText, secondary && styles.buttonTextSecondary]}
      >
        {title}
      </Text>
    </TouchableOpacity>
  );
}
function LoginCard({ onPress }: { onPress: () => void }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyTitle}>Hesabınla devam et</Text>
      <Text style={styles.muted}>
        Randevu almak, mesajlaşmak veya salon açmak için giriş yap.
      </Text>
      <Button title="Giriş yap" onPress={onPress} />
    </View>
  );
}
function Choice({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      onPress={onPress}
      style={[styles.choice, selected && styles.choiceSelected]}
    >
      <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}
function BarberTags({
  barbers,
  onSelectBarber,
}: {
  barbers?: ShopBarber[];
  onSelectBarber?: (barber: Pick<ShopBarber, "id" | "name">) => void;
}) {
  if (!barbers?.length) return null;
  return (
    <View style={styles.barberTags}>
      {barbers.map((barber) => (
        <TouchableOpacity
          key={barber.id}
          accessibilityRole="button"
          accessibilityLabel={`${barber.name} ustasını seç`}
          onPress={() => onSelectBarber?.(barber)}
          style={styles.barberTag}
        >
          <Text style={styles.barberTagText}>{barber.name}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function BarberScheduleEditor({
  barbers,
  selectedBarberId,
  onSelectBarber,
  date,
  hours,
  blockedSlots,
  loading,
  error,
  pending,
  onToggle,
}: {
  barbers: ShopBarber[];
  selectedBarberId: number | null;
  onSelectBarber: (barberId: number) => void;
  date: string;
  hours?: ScheduleHours;
  blockedSlots: BlockedSlot[];
  loading: boolean;
  error: boolean;
  pending: boolean;
  onToggle: (time: string) => void;
}) {
  const times = getScheduleTimes(hours);
  const blockedByTime = new Map(
    blockedSlots.map((slot) => [slot.time, slot.reason]),
  );
  return (
    <View style={styles.panel}>
      <Text style={styles.subheading}>Bugünkü Açık Saatlerimi Düzenle</Text>
      <Text style={styles.muted}>
        {WEEKDAYS[getIstanbulWeekday(date)]} · {date} · Saatlere dokunarak Açık
        / Kapalı (Mola) durumunu değiştirin.
      </Text>
      {barbers.length > 1 && (
        <View style={styles.slotWrap}>
          {barbers.map((barber) => (
            <Choice
              key={barber.id}
              label={barber.name}
              selected={barber.id === selectedBarberId}
              onPress={() => onSelectBarber(barber.id)}
            />
          ))}
        </View>
      )}
      {!barbers.length && (
        <Text style={styles.muted}>Önce salona bir usta ekleyin.</Text>
      )}
      {!!barbers.length && !hours && (
        <Text style={styles.muted}>
          Bugün için salon çalışma saatleri tanımlanmamış.
        </Text>
      )}
      {loading && <Text style={styles.muted}>Kapalı saatler yükleniyor…</Text>}
      {error && (
        <Text style={styles.pendingBookingNotice}>
          Kapalı saat bilgileri alınamadı. Lütfen tekrar deneyin.
        </Text>
      )}
      <View style={styles.slotWrap}>
        {times.map((time) => {
          const reason = blockedByTime.get(time);
          const closed = reason !== undefined;
          return (
            <TouchableOpacity
              key={time}
              accessibilityRole="button"
              disabled={pending || selectedBarberId === null}
              onPress={() => onToggle(time)}
              style={[
                styles.scheduleSlot,
                closed ? styles.scheduleSlotClosed : styles.scheduleSlotOpen,
              ]}
            >
              <Text
                style={[
                  styles.scheduleSlotText,
                  closed && styles.scheduleSlotTextClosed,
                ]}
              >
                {time} · {closed ? `Kapalı (${reason})` : "Açık"}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

function StatusChip({ status }: { status: string }) {
  const labels: Record<string, string> = {
    requested: "Onay bekliyor",
    accepted: "Onaylandı",
    rejected: "Reddedildi",
    cancelled: "İptal",
    completed: "Tamamlandı",
  };
  return (
    <View style={styles.status}>
      <Text style={styles.statusLabel}>{labels[status] ?? status}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.paper },
  content: {
    paddingHorizontal: 20,
    paddingTop: 38,
    paddingBottom: 38,
    width: "100%",
    maxWidth: 700,
    alignSelf: "center",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 18,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  brandBlock: { gap: 3 },
  kicker: {
    color: C.olive,
    fontSize: 15,
    fontWeight: "800",
    letterSpacing: 1.4,
  },
  account: {
    borderColor: C.line,
    borderWidth: 1,
    backgroundColor: C.white,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 22,
  },
  accountText: { color: C.ink, fontSize: 12, fontWeight: "700" },
  logoutCompact: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: "#FDE8E7",
    borderColor: "#F2B8B5",
    borderWidth: 1,
  },
  logoutCompactText: { color: "#B42318", fontSize: 11, fontWeight: "800" },
  logoutSettingsButton: {
    padding: 13,
    marginBottom: 14,
    borderRadius: 12,
    alignItems: "center",
    backgroundColor: "#FDE8E7",
    borderColor: "#F2B8B5",
    borderWidth: 1,
  },
  logoutSettingsText: {
    color: "#B42318",
    fontSize: 12,
    fontWeight: "800",
    textAlign: "center",
  },
  hero: {
    backgroundColor: C.olive,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 16,
    paddingHorizontal: 18,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.22)",
    marginBottom: 20,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  heroEyebrow: {
    color: "#F3E9D2",
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 3,
    textAlign: "center",
    marginBottom: 6,
  },
  heroTitle: {
    color: "#FFFFFF",
    fontSize: 19,
    fontWeight: "800",
    letterSpacing: 0.3,
    textAlign: "center",
  },
  nav: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginBottom: 18 },
  navItem: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
  },
  navItemActive: { backgroundColor: C.olive, borderColor: C.olive },
  navText: { color: C.muted, fontWeight: "700", fontSize: 10 },
  navTextActive: { color: C.white },
  notice: {
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
  },
  noticeSuccess: { backgroundColor: "#E7ECDD" },
  noticeError: {
    backgroundColor: "#FDE8E7",
    borderWidth: 1,
    borderColor: "#F2B8B5",
  },
  noticeText: { color: C.olive, fontSize: 12, fontWeight: "700" },
  noticeErrorText: { color: "#B42318" },
  queryNotice: {
    color: C.muted,
    backgroundColor: C.white,
    borderColor: C.line,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    fontSize: 11,
    lineHeight: 16,
  },
  sectionHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 13,
  },
  sectionTitle: { marginBottom: 13 },
  heading: {
    color: C.ink,
    fontSize: 19,
    fontWeight: "800",
    letterSpacing: -0.3,
  },
  subheading: {
    color: C.ink,
    fontSize: 15,
    fontWeight: "800",
    marginTop: 19,
    marginBottom: 9,
  },
  link: { color: C.olive, fontSize: 11, fontWeight: "800" },
  audienceChoices: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 12,
    marginVertical: 8,
  },
  audienceButton: {
    width: 145,
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
    borderWidth: 1,
  },
  audienceMen: {
    backgroundColor: "#E0F2FE",
    borderColor: "#0369A1",
  },
  audienceMenSelected: { backgroundColor: "#0284C7" },
  audienceWomen: {
    backgroundColor: "#FCE7F3",
    borderColor: "#BE185D",
  },
  audienceWomenSelected: { backgroundColor: "#DB2777" },
  audienceButtonText: { color: C.ink, fontSize: 15, fontWeight: "800" },
  audienceMenText: { color: "#0369A1" },
  audienceWomenText: { color: "#BE185D" },
  audienceButtonTextSelected: { color: C.white },
  muted: { color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 4 },
  description: { color: C.ink, fontSize: 12, lineHeight: 18, marginTop: 8 },
  shopCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    backgroundColor: C.white,
    borderColor: C.line,
    borderWidth: 1,
    borderRadius: 15,
    padding: 12,
    marginTop: 8,
  },
  shopCardActive: { borderColor: C.olive, backgroundColor: C.soft },
  shopBadge: {
    width: 38,
    height: 38,
    borderRadius: 13,
    backgroundColor: C.soft,
    alignItems: "center",
    justifyContent: "center",
  },
  shopBadgeText: { color: C.olive, fontSize: 17, fontWeight: "800" },
  shopCardBody: { flex: 1 },
  shopName: { color: C.ink, fontSize: 13, fontWeight: "800" },
  barberTags: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
    marginTop: 5,
  },
  barberTag: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: C.soft,
    borderWidth: 1,
    borderColor: "#D8E0D2",
  },
  barberTagText: { color: C.olive, fontSize: 9, fontWeight: "700" },
  selectedBarberNotice: {
    alignSelf: "flex-start",
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: C.soft,
    color: C.olive,
    fontSize: 12,
    fontWeight: "800",
  },
  pendingBookingNotice: {
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
    backgroundColor: "#FDE8E7",
    color: "#B42318",
    fontSize: 11,
    fontWeight: "700",
    lineHeight: 16,
  },
  customerPhone: {
    color: C.ink,
    fontSize: 11,
    fontWeight: "700",
    marginTop: 8,
  },
  whatsAppButton: {
    alignItems: "center",
    padding: 11,
    marginTop: 9,
    borderRadius: 10,
    backgroundColor: "#25D366",
  },
  whatsAppButtonText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
    textAlign: "center",
  },
  barberEditButton: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: C.soft,
  },
  barberEditText: { color: C.olive, fontSize: 10, fontWeight: "800" },
  barberDeleteButton: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: "#FDE8E7",
  },
  barberDeleteText: { color: "#B42318", fontSize: 10, fontWeight: "800" },
  shopInfo: { color: C.olive, fontSize: 10, marginTop: 5 },
  arrow: { color: C.olive, fontSize: 20, fontWeight: "700" },
  panel: {
    padding: 15,
    marginTop: 14,
    borderRadius: 17,
    backgroundColor: C.white,
    borderColor: C.line,
    borderWidth: 1,
  },
  secondaryButton: {
    alignSelf: "flex-start",
    paddingVertical: 9,
    paddingHorizontal: 12,
    marginTop: 10,
    borderRadius: 11,
    backgroundColor: C.soft,
  },
  secondaryText: { color: C.olive, fontWeight: "800", fontSize: 11 },
  service: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    backgroundColor: C.white,
    borderWidth: 1,
    borderColor: C.line,
    padding: 12,
    borderRadius: 13,
    marginBottom: 7,
  },
  serviceActive: { borderColor: C.olive, backgroundColor: C.soft },
  serviceName: { color: C.ink, fontSize: 12, fontWeight: "800" },
  price: { color: C.ink, fontSize: 12, fontWeight: "800" },
  plus: {
    color: C.olive,
    fontSize: 17,
    fontWeight: "800",
    width: 20,
    textAlign: "center",
  },
  input: {
    backgroundColor: "#FAF9F5",
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 11,
    paddingVertical: 11,
    paddingHorizontal: 12,
    marginTop: 8,
    color: C.ink,
    fontSize: 12,
  },
  inputWithSuffix: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 11,
    backgroundColor: "#FAF9F5",
  },
  suffixInput: {
    flex: 1,
    paddingVertical: 11,
    color: C.ink,
    fontSize: 12,
  },
  inputSuffix: {
    marginLeft: 8,
    color: C.muted,
    fontSize: 12,
    fontWeight: "700",
  },
  locationButton: {
    padding: 12,
    marginTop: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.olive,
    backgroundColor: C.soft,
    alignItems: "center",
  },
  locationButtonDisabled: { opacity: 0.6 },
  locationButtonText: {
    color: C.olive,
    fontSize: 12,
    fontWeight: "800",
  },
  locationPreview: {
    gap: 6,
    marginTop: 8,
    marginBottom: 8,
  },
  locationCoordinates: {
    color: C.muted,
    fontSize: 10,
    fontWeight: "700",
  },
  multiline: { minHeight: 70, textAlignVertical: "top" },
  inline: { flexDirection: "row", gap: 8, alignItems: "center", marginTop: 6 },
  slotWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
    marginVertical: 10,
  },
  slot: {
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 11,
    backgroundColor: C.soft,
    borderColor: C.olive,
    borderWidth: 1,
  },
  slotBusy: { backgroundColor: "#F0EEEA", borderColor: C.line },
  slotSelected: { backgroundColor: C.olive },
  slotText: { color: C.olive, fontSize: 11, fontWeight: "800" },
  slotTextBusy: { color: "#A4A49E" },
  slotTextSelected: { color: C.white },
  scheduleSlot: {
    paddingVertical: 9,
    paddingHorizontal: 11,
    borderRadius: 11,
    borderWidth: 1,
  },
  scheduleSlotOpen: { backgroundColor: "#E8F5EC", borderColor: "#A5D6B2" },
  scheduleSlotClosed: { backgroundColor: "#FDE8E7", borderColor: "#F2B8B5" },
  scheduleSlotText: { color: "#237A3B", fontSize: 10, fontWeight: "800" },
  scheduleSlotTextClosed: { color: "#B42318" },
  button: {
    padding: 13,
    marginTop: 10,
    backgroundColor: C.olive,
    alignItems: "center",
    borderRadius: 12,
  },
  buttonSecondary: {
    backgroundColor: C.white,
    borderWidth: 1,
    borderColor: C.olive,
  },
  buttonText: { color: C.white, fontSize: 11, fontWeight: "800" },
  buttonTextSecondary: { color: C.olive },
  appointment: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 13,
    backgroundColor: C.white,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 13,
    marginBottom: 8,
  },
  membershipCard: {
    padding: 16,
    marginBottom: 14,
    borderRadius: 17,
    backgroundColor: "#F1EFE6",
    borderColor: "#DED9CA",
    borderWidth: 1,
  },
  membershipEyebrow: {
    color: C.olive,
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 1.1,
  },
  membershipTitle: {
    color: C.ink,
    fontSize: 17,
    fontWeight: "800",
    marginTop: 6,
  },
  membershipDetails: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 15,
    paddingTop: 13,
    borderTopWidth: 1,
    borderTopColor: "#DED9CA",
  },
  membershipLabel: { color: C.muted, fontSize: 10 },
  membershipPlan: {
    color: C.ink,
    fontSize: 13,
    fontWeight: "700",
    marginTop: 4,
  },
  membershipQuota: { alignItems: "flex-end" },
  membershipCount: {
    color: C.olive,
    fontSize: 20,
    fontWeight: "800",
    marginTop: 2,
  },
  membershipNote: {
    color: C.muted,
    fontSize: 10,
    lineHeight: 15,
    marginTop: 12,
  },
  status: {
    borderRadius: 12,
    paddingVertical: 6,
    paddingHorizontal: 8,
    backgroundColor: "#F3EDD9",
  },
  statusLabel: { color: C.amber, fontSize: 9, fontWeight: "800" },
  appointmentHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  statusDot: { color: C.olive },
  messageList: { gap: 8, marginVertical: 12 },
  messageBubble: {
    padding: 11,
    borderRadius: 14,
    backgroundColor: "#ECEAE1",
    maxWidth: "88%",
    alignSelf: "flex-start",
  },
  myBubble: { backgroundColor: C.soft, alignSelf: "flex-end" },
  messageText: { color: C.ink, fontSize: 12, lineHeight: 17 },
  messageTime: { color: C.muted, fontSize: 9, marginTop: 5 },
  sendRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  sendButton: {
    backgroundColor: C.olive,
    borderRadius: 11,
    padding: 12,
    marginTop: 8,
  },
  sendText: { color: C.white, fontSize: 10, fontWeight: "800" },
  notification: {
    padding: 11,
    marginTop: 7,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
  },
  empty: {
    backgroundColor: C.white,
    alignItems: "center",
    padding: 20,
    marginTop: 12,
    borderRadius: 16,
  },
  emptyTitle: {
    color: C.ink,
    fontWeight: "800",
    fontSize: 15,
    marginBottom: 5,
  },
  loginModalBackdrop: {
    flex: 1,
    justifyContent: "center",
    padding: 20,
    backgroundColor: "rgba(25, 30, 24, 0.58)",
  },
  loginModalFrame: { width: "100%", maxWidth: 460, alignSelf: "center" },
  loginModalCard: {
    padding: 22,
    borderRadius: 22,
    backgroundColor: C.white,
    borderWidth: 1,
    borderColor: C.line,
  },
  loginModalHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  loginModalTitleBlock: { flex: 1 },
  loginModalEyebrow: {
    color: C.olive,
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 1.3,
  },
  loginModalTitle: {
    color: C.ink,
    fontSize: 20,
    fontWeight: "800",
    marginTop: 5,
  },
  loginModalClose: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
    backgroundColor: C.paper,
  },
  loginModalCloseText: { color: C.muted, fontSize: 24, lineHeight: 27 },
  loginModalHint: {
    color: C.muted,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 8,
    marginBottom: 8,
  },
  emailVerificationHint: {
    color: C.muted,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 6,
  },
  verificationBackButton: {
    alignSelf: "center",
    padding: 10,
    marginTop: 4,
  },
  loginRoleLabel: {
    color: C.ink,
    fontSize: 11,
    fontWeight: "700",
    marginTop: 16,
    marginBottom: 7,
  },
  loginRoleOption: {
    paddingVertical: 12,
    paddingHorizontal: 13,
    marginBottom: 7,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: "#FAF9F5",
  },
  loginRoleOptionSelected: {
    borderColor: C.olive,
    backgroundColor: C.soft,
  },
  loginRoleText: { color: C.muted, fontSize: 11, fontWeight: "700" },
  loginRoleTextSelected: { color: C.olive },
  loginSubmitDisabled: { opacity: 0.65 },
  choice: {
    paddingVertical: 9,
    paddingHorizontal: 11,
    borderRadius: 18,
    borderColor: C.line,
    borderWidth: 1,
    backgroundColor: C.white,
  },
  choiceSelected: { backgroundColor: C.olive, borderColor: C.olive },
  choiceText: { color: C.muted, fontSize: 10, fontWeight: "700" },
  choiceTextSelected: { color: C.white },
  poweredFooter: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 7,
    marginTop: 27,
    marginBottom: 10,
  },
  poweredText: { color: C.muted, fontSize: 10 },
  poweredLogo: { width: 78, height: 20 },
  settingsFooter: {
    alignItems: "center",
    marginTop: 27,
    marginBottom: 10,
  },
  settingsFooterLogo: { width: 180, height: 46 },
  footer: {
    textAlign: "center",
    color: C.muted,
    fontSize: 9,
    marginTop: 10,
    letterSpacing: 0.4,
  },
  mapAttribution: {
    color: C.muted,
    fontSize: 9,
    marginTop: 5,
  },
});
