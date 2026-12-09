import Constants from "expo-constants";
import { startOAuthLogin } from "@/constants/oauth";
import { ScreenContainer } from "@/components/screen-container";
import { ShopMap } from "@/components/shop-map";
import { trpc } from "@/lib/trpc";
import { useEffect, useMemo, useState } from "react";
import {
  Image,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

type Page = "Salonlar" | "Randevular" | "Mesajlar" | "Salon yönetimi";
type Shop = {
  id: number;
  name: string;
  description: string | null;
  address: string;
  latitude: number;
  longitude: number;
  phone: string | null;
  ownerId: number;
};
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

export default function HomeScreen() {
  const utils = trpc.useUtils();
  const me = trpc.auth.me.useQuery();
  const shopsQuery = trpc.marketplace.listShops.useQuery();
  const shops = (shopsQuery.data ?? []) as Shop[];
  const myShopsQuery = trpc.marketplace.myShops.useQuery(undefined, {
    enabled: !!me.data,
  });
  const [page, setPage] = useState<Page>("Salonlar");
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
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [date, setDate] = useState(() =>
    new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
  );
  const [customService, setCustomService] = useState("");
  const [notice, setNotice] = useState("");
  const [bookingId, setBookingId] = useState<number | null>(null);
  const [shopForm, setShopForm] = useState({
    name: "",
    address: "",
    description: "",
    phone: "",
  });
  const [serviceForm, setServiceForm] = useState({
    audience: "women" as "men" | "women",
    category: "hair" as "hair" | "beard" | "care",
    name: "",
    price: "",
    duration: "30",
  });
  const [hourForm, setHourForm] = useState({
    weekday: "1",
    opensAt: "09:00",
    closesAt: "18:00",
    slotMinutes: "30",
  });
  const [reply, setReply] = useState("");

  const selectedShop = useMemo(
    () =>
      (shopsQuery.data ?? []).find((shop) => shop.id === selectedShopId) as
        | Shop
        | undefined,
    [shopsQuery.data, selectedShopId],
  );
  const ownShops = myShopsQuery.data ?? [];
  const ownShop = useMemo(
    () =>
      (ownShops as Shop[]).find((shop) => shop.id === selectedShopId) ??
      (ownShops[0] as Shop | undefined),
    [ownShops, selectedShopId],
  );
  const details = trpc.marketplace.shopDetails.useQuery(
    { shopId: selectedShopId ?? 0 },
    { enabled: selectedShopId !== null },
  );
  const visibleServices = (details.data?.services ?? []).filter(
    (service) =>
      (!selectedAudience || service.audience === selectedAudience) &&
      (!categoryFilter || service.category === categoryFilter),
  );
  const availableCategories =
    selectedAudience === "men"
      ? (["hair", "beard", "care"] as const)
      : (["hair", "care"] as const);
  const duration =
    details.data?.services.find((item) => item.id === selectedServiceId)
      ?.durationMinutes ?? 30;
  const availability = trpc.marketplace.availability.useQuery(
    { shopId: selectedShopId ?? 0, date, durationMinutes: duration },
    {
      enabled:
        selectedShopId !== null &&
        page === "Salonlar" &&
        (!!selectedServiceId || !!customService.trim()),
    },
  );
  const customerBookings = trpc.marketplace.appointmentsForMe.useQuery(
    undefined,
    { enabled: !!me.data },
  );
  const shopBookings = trpc.marketplace.appointmentsForShop.useQuery(
    { shopId: ownShop?.id ?? 0 },
    {
      enabled:
        !!me.data &&
        (page === "Salon yönetimi" || page === "Mesajlar") &&
        !!ownShop,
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
      await utils.marketplace.listShops.invalidate();
      await utils.marketplace.myShops.invalidate();
      setSelectedShopId(shop?.id ?? null);
      setPage("Salon yönetimi");
    },
    onError: (error) => show(error.message),
  });
  const updateShop = trpc.marketplace.updateShop.useMutation({
    onSuccess: async () => {
      setNotice("Salon profili güncellendi.");
      await utils.marketplace.listShops.invalidate();
      await utils.marketplace.myShops.invalidate();
    },
    onError: (error) => show(error.message),
  });
  const saveService = trpc.marketplace.saveService.useMutation({
    onSuccess: async () => {
      setNotice("Hizmet ve fiyat bilgisi kaydedildi.");
      await utils.marketplace.shopDetails.invalidate();
      setEditingServiceId(null);
      setServiceForm((v) => ({ ...v, name: "", price: "" }));
    },
    onError: (error) => show(error.message),
  });
  const saveHours = trpc.marketplace.saveHours.useMutation({
    onSuccess: async () => {
      setNotice("Çalışma saatleri kaydedildi.");
      await utils.marketplace.shopDetails.invalidate();
    },
    onError: (error) => show(error.message),
  });
  const createAppointment = trpc.marketplace.createAppointment.useMutation({
    onSuccess: async () => {
      setNotice(
        "Talebin salona iletildi. Yanıt gelince burada bildirim göreceksin.",
      );
      setSelectedSlot(null);
      setCustomService("");
      await utils.marketplace.appointmentsForMe.invalidate();
      await utils.marketplace.myNotifications.invalidate();
    },
    onError: (error) => show(error.message),
  });
  const decide = trpc.marketplace.decideAppointment.useMutation({
    onSuccess: async () => {
      setNotice("Randevu yanıtın müşteriye iletildi.");
      await utils.marketplace.appointmentsForShop.invalidate();
      await utils.marketplace.myNotifications.invalidate();
    },
    onError: (error) => show(error.message),
  });
  const sendMessage = trpc.marketplace.sendMessage.useMutation({
    onSuccess: async () => {
      setReply("");
      await utils.marketplace.listMessages.invalidate({
        appointmentId: bookingId ?? 0,
      });
    },
    onError: (error) => show(error.message),
  });
  const registerPush = trpc.marketplace.registerPushToken.useMutation();

  useEffect(() => {
    if (
      me.data?.role === "barber" &&
      page === "Salon yönetimi" &&
      !selectedShopId &&
      ownShops.length
    )
      setSelectedShopId(ownShops[0].id);
  }, [me.data?.role, page, selectedShopId, ownShops]);
  useEffect(() => {
    if (ownShop)
      setShopForm({
        name: ownShop.name,
        address: ownShop.address,
        description: ownShop.description ?? "",
        phone: ownShop.phone ?? "",
      });
  }, [ownShop?.id]);
  useEffect(() => {
    const saved = details.data?.hours.find(
      (hours) => hours.weekday === Number(hourForm.weekday),
    );
    setHourForm((current) => ({
      ...current,
      opensAt: saved?.opensAt ?? "09:00",
      closesAt: saved?.closesAt ?? "18:00",
      slotMinutes: String(saved?.slotMinutes ?? 30),
    }));
  }, [ownShop?.id, hourForm.weekday, details.data?.hours]);

  const show = (text: string) => {
    setNotice(text);
  };
  const login = async () => {
    try {
      await startOAuthLogin();
    } catch (e) {
      show(e instanceof Error ? e.message : "Giriş başlatılamadı.");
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
      );
    }
  };

  const createSalon = () => {
    if (!me.data) {
      show("Önce hesabınla giriş yap.");
      void login();
      return;
    }
    createShop.mutate({
      name: shopForm.name.trim(),
      address: shopForm.address.trim(),
      description: shopForm.description,
      phone: shopForm.phone || undefined,
    });
  };

  const submitBooking = () => {
    if (!me.data) {
      show("Randevu isteği göndermek için giriş yap.");
      void login();
      return;
    }
    if (
      !selectedShopId ||
      !selectedSlot ||
      (!selectedServiceId && !customService.trim())
    ) {
      show("Hizmet ve boş saat seç.");
      return;
    }
    const startsAt = new Date(`${date}T${selectedSlot}:00+03:00`).toISOString();
    createAppointment.mutate({
      shopId: selectedShopId,
      serviceId: selectedServiceId ?? undefined,
      customService: customService || undefined,
      startsAt,
    });
  };

  const openDirections = (shop: Shop) => {
    void Linking.openURL(
      `https://www.google.com/maps/dir/?api=1&destination=${shop.latitude},${shop.longitude}`,
    );
  };

  return (
    <ScreenContainer style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={styles.brandBlock}>
            <Text style={styles.kicker}>KUAFÖRÜN CEPTE</Text>
          </View>
          <TouchableOpacity
            style={styles.account}
            onPress={() =>
              me.data
                ? (setPage("Salon yönetimi"), myShopsQuery.refetch())
                : void login()
            }
          >
            <Text style={styles.accountText}>
              {me.data?.name?.split(" ")[0] ?? "Giriş yap"}
            </Text>
          </TouchableOpacity>
        </View>
        <View style={styles.hero}>
          <Text style={styles.heroEyebrow}>
            S I R A   B E K L E M E
          </Text>
          <Text style={styles.heroTitle}>
            Saatini Seç  /  Randevunu Al
          </Text>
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
          <TouchableOpacity style={styles.notice} onPress={() => setNotice("")}>
            <Text style={styles.noticeText}>{notice} ×</Text>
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
                  setPage("Salon yönetimi");
                  if (!me.data) void login();
                }}
              >
                <Text style={styles.link}>Salonunu aç +</Text>
              </TouchableOpacity>
            </View>
            <ShopMap
              shops={shops}
              selectedId={selectedShopId}
              onSelect={(shop) => {
                setSelectedShopId(shop.id);
                setSelectedServiceId(null);
                setSelectedSlot(null);
              }}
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
                      setPage("Salon yönetimi");
                      if (!me.data) void login();
                    }}
                  />
                </View>
              )}
            {shops.map((shop) => (
              <TouchableOpacity
                key={shop.id}
                onPress={() => {
                  setSelectedShopId(shop.id);
                  setSelectedServiceId(null);
                  setSelectedSlot(null);
                }}
                style={[
                  styles.shopCard,
                  selectedShopId === shop.id && styles.shopCardActive,
                ]}
              >
                <View style={styles.shopBadge}>
                  <Text style={styles.shopBadgeText}>
                    {shop.name.slice(0, 1).toUpperCase()}
                  </Text>
                </View>
                <View style={styles.shopCardBody}>
                  <Text style={styles.shopName}>{shop.name}</Text>
                  <Text style={styles.muted} numberOfLines={2}>
                    {shop.address}
                  </Text>
                  <Text style={styles.shopInfo}>
                    {shop.description || "Hizmetleri ve fiyatları görüntüle"}
                  </Text>
                </View>
                <Text style={styles.arrow}>›</Text>
              </TouchableOpacity>
            ))}
            {selectedShop && (
              <View style={styles.panel}>
                <Text style={styles.heading}>{selectedShop.name}</Text>
                <Text style={styles.muted}>{selectedShop.address}</Text>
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
                    Google Maps'te yol tarifi ↗
                  </Text>
                </TouchableOpacity>
                <Text style={styles.subheading}>Hizmet ve fiyat listesi</Text>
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
                      selectedServiceId === service.id && styles.serviceActive,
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
                      placeholder="YYYY-AA-GG"
                      style={styles.input}
                    />
                    <View style={styles.slotWrap}>
                      {(availability.data ?? []).map((slot) => (
                        <TouchableOpacity
                          key={slot.time}
                          disabled={!slot.available}
                          onPress={() => setSelectedSlot(slot.time)}
                          style={[
                            styles.slot,
                            !slot.available && styles.slotBusy,
                            selectedSlot === slot.time && styles.slotSelected,
                          ]}
                        >
                          <Text
                            style={[
                              styles.slotText,
                              !slot.available && styles.slotTextBusy,
                              selectedSlot === slot.time &&
                                styles.slotTextSelected,
                            ]}
                          >
                            {slot.time}
                            {!slot.available ? " · Dolu" : ""}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    <Text style={styles.muted}>
                      Talep kuaför onaylayana kadar kesinleşmez.
                    </Text>
                  </>
                )}
                <Text style={styles.subheading}>Listede olmayan hizmet</Text>
                <TextInput
                  value={customService}
                  onChangeText={(value) => {
                    setCustomService(value);
                    if (value) setSelectedServiceId(null);
                    setSelectedSlot(null);
                  }}
                  placeholder="Özel hizmet isteğini yaz"
                  style={styles.input}
                />
                {selectedSlot &&
                  (selectedServiceId || customService.trim()) && (
                    <Button
                      title={
                        createAppointment.isPending
                          ? "Gönderiliyor…"
                          : "Randevu talebi gönder"
                      }
                      onPress={submitBooking}
                    />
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
                <TouchableOpacity
                  key={booking.id}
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
                    <Text style={styles.muted}>
                      {new Date(booking.startsAt).toLocaleString("tr-TR", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </Text>
                  </View>
                  <StatusChip status={booking.status} />
                </TouchableOpacity>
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
                        placeholder="Salonla mesajlaş"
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
            <SectionTitle
              title={ownShop ? "Salon yönetimi" : "Kendi salonunu aç"}
              subtitle="Salonunu, fiyatlarını ve randevularını tek yerden yönet"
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
                        onPress={() => setSelectedShopId(shop.id)}
                        style={styles.appointment}
                      >
                        <Text style={styles.serviceName}>{shop.name}</Text>
                        <Text style={styles.arrow}>›</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
                {!ownShop && (
                  <View style={styles.panel}>
                    <Text style={styles.subheading}>İşletme profili</Text>
                    <TextInput
                      value={shopForm.name}
                      onChangeText={(name) =>
                        setShopForm({ ...shopForm, name })
                      }
                      placeholder="Salon adı"
                      style={styles.input}
                    />
                    <TextInput
                      value={shopForm.address}
                      onChangeText={(address) =>
                        setShopForm({ ...shopForm, address })
                      }
                      placeholder="Açık adres (ilçe, şehir ve cadde)"
                      style={styles.input}
                    />
                    <TextInput
                      value={shopForm.description}
                      onChangeText={(description) =>
                        setShopForm({ ...shopForm, description })
                      }
                      placeholder="Salon açıklaması"
                      multiline
                      style={[styles.input, styles.multiline]}
                    />
                    <TextInput
                      value={shopForm.phone}
                      onChangeText={(phone) =>
                        setShopForm({ ...shopForm, phone })
                      }
                      placeholder="Telefon (isteğe bağlı)"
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
                        value={shopForm.name}
                        onChangeText={(name) =>
                          setShopForm({ ...shopForm, name })
                        }
                        placeholder="Salon adı"
                        style={styles.input}
                      />
                      <TextInput
                        value={shopForm.address}
                        onChangeText={(address) =>
                          setShopForm({ ...shopForm, address })
                        }
                        placeholder="Açık adres"
                        style={styles.input}
                      />
                      <TextInput
                        value={shopForm.description}
                        onChangeText={(description) =>
                          setShopForm({ ...shopForm, description })
                        }
                        placeholder="Salon açıklaması"
                        multiline
                        style={[styles.input, styles.multiline]}
                      />
                      <TextInput
                        value={shopForm.phone}
                        onChangeText={(phone) =>
                          setShopForm({ ...shopForm, phone })
                        }
                        placeholder="Telefon"
                        style={styles.input}
                      />
                      <Button
                        title={
                          updateShop.isPending
                            ? "Kaydediliyor…"
                            : "Profili güncelle"
                        }
                        onPress={() =>
                          updateShop.mutate({
                            shopId: ownShop.id,
                            name: shopForm.name.trim(),
                            address: shopForm.address.trim(),
                            description: shopForm.description,
                            phone: shopForm.phone || undefined,
                          })
                        }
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
                        style={styles.input}
                      />
                      <View style={styles.inline}>
                        <TextInput
                          value={serviceForm.price}
                          onChangeText={(price) =>
                            setServiceForm({ ...serviceForm, price })
                          }
                          placeholder="Fiyat (₺)"
                          keyboardType="decimal-pad"
                          style={[styles.input, { flex: 1 }]}
                        />
                        <TextInput
                          value={serviceForm.duration}
                          onChangeText={(duration) =>
                            setServiceForm({ ...serviceForm, duration })
                          }
                          placeholder="Süre (dk)"
                          keyboardType="number-pad"
                          style={[styles.input, { flex: 1 }]}
                        />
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
                      <Text style={styles.subheading}>Çalışma saatleri</Text>
                      <View style={styles.slotWrap}>
                        {WEEKDAYS.map((day, index) => (
                          <Choice
                            key={day}
                            label={day.slice(0, 3)}
                            selected={hourForm.weekday === String(index)}
                            onPress={() =>
                              setHourForm({
                                ...hourForm,
                                weekday: String(index),
                              })
                            }
                          />
                        ))}
                      </View>
                      <View style={styles.inline}>
                        <TextInput
                          value={hourForm.opensAt}
                          onChangeText={(opensAt) =>
                            setHourForm({ ...hourForm, opensAt })
                          }
                          placeholder="Açılış 09:00"
                          style={[styles.input, { flex: 1 }]}
                        />
                        <TextInput
                          value={hourForm.closesAt}
                          onChangeText={(closesAt) =>
                            setHourForm({ ...hourForm, closesAt })
                          }
                          placeholder="Kapanış 18:00"
                          style={[styles.input, { flex: 1 }]}
                        />
                      </View>
                      <TextInput
                        value={hourForm.slotMinutes}
                        onChangeText={(slotMinutes) =>
                          setHourForm({ ...hourForm, slotMinutes })
                        }
                        placeholder="Aralık dakika, ör. 30"
                        keyboardType="number-pad"
                        style={styles.input}
                      />
                      <Button
                        title="Saatleri kaydet"
                        onPress={() =>
                          saveHours.mutate({
                            shopId: ownShop.id,
                            weekday: Number(hourForm.weekday),
                            opensAt: hourForm.opensAt,
                            closesAt: hourForm.closesAt,
                            slotMinutes: Number(hourForm.slotMinutes),
                          })
                        }
                      />
                    </View>
                    <View>
                      <Text style={styles.subheading}>Randevu talepleri</Text>
                      {(shopBookings.data ?? []).map((booking) => (
                        <View key={booking.id} style={styles.panel}>
                          <View style={styles.appointmentHeader}>
                            <Text style={styles.serviceName}>
                              {booking.serviceName}
                            </Text>
                            <StatusChip status={booking.status} />
                          </View>
                          <Text style={styles.muted}>
                            {new Date(booking.startsAt).toLocaleString(
                              "tr-TR",
                              { dateStyle: "short", timeStyle: "short" },
                            )}
                          </Text>
                          {booking.status === "requested" && (
                            <>
                              <TextInput
                                value={reply}
                                onChangeText={setReply}
                                placeholder="Red sebebi / alternatif saat (isteğe bağlı)"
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
                      ))}
                    </View>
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
      <Button title="Manus hesabıyla giriş yap" onPress={onPress} />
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
    backgroundColor: "#E7ECDD",
    borderRadius: 12,
    marginBottom: 12,
  },
  noticeText: { color: C.olive, fontSize: 12, fontWeight: "700" },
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
