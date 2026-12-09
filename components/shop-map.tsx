import Constants from "expo-constants";
import {
  ImageBackground,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";

type ShopPin = {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
};
type Props = {
  shops: ShopPin[];
  selectedId?: number | null;
  onSelect: (shop: ShopPin) => void;
};

const extra = (Constants.expoConfig?.extra ?? {}) as Record<
  string,
  string | undefined
>;
const mapsBase = extra.mapsApiBaseUrl?.replace(/\/$/, "") ?? "";
const browserKey = extra.mapsBrowserKey ?? "";

export function ShopMap({ shops, selectedId, onSelect }: Props) {
  const markers = shops;
  if (!markers.length)
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>Henüz haritada salon yok</Text>
        <Text style={styles.caption}>Kayıtlı salonlar burada görünür.</Text>
      </View>
    );

  const markerQuery = markers
    .map(
      (shop, index) =>
        `markers=color:0x596B50|label:${String.fromCharCode(65 + (index % 26))}|${shop.latitude},${shop.longitude}`,
    )
    .join("&");
  const visibleQuery = `visible=${encodeURIComponent(markers.map((shop) => `${shop.latitude},${shop.longitude}`).join("|"))}`;
  const mapUri =
    mapsBase && browserKey
      ? `${mapsBase}/v1/maps/proxy/maps/api/staticmap?size=640x360&scale=2&${markerQuery}&${visibleQuery}&key=${encodeURIComponent(browserKey)}`
      : "";
  const lats = markers.map((shop) => shop.latitude),
    lngs = markers.map((shop) => shop.longitude);
  const minLat = Math.min(...lats),
    maxLat = Math.max(...lats),
    minLng = Math.min(...lngs),
    maxLng = Math.max(...lngs);

  return (
    <View style={styles.wrap}>
      {mapUri ? (
        <ImageBackground
          source={{ uri: mapUri }}
          resizeMode="cover"
          style={styles.map}
          imageStyle={styles.mapImage}
        >
          {markers.map((shop, index) => {
            const leftPct =
              maxLng === minLng
                ? 50
                : 12 + ((shop.longitude - minLng) / (maxLng - minLng)) * 76;
            const topPct =
              maxLat === minLat
                ? 48
                : 12 + ((maxLat - shop.latitude) / (maxLat - minLat)) * 70;
            return (
              <TouchableOpacity
                key={shop.id}
                accessibilityRole="button"
                accessibilityLabel={`${shop.name} salonunu seç`}
                onPress={() => onSelect(shop)}
                style={[
                  styles.pin,
                  { left: `${leftPct}%`, top: `${topPct}%` },
                  selectedId === shop.id && styles.pinSelected,
                ]}
              >
                <Text style={styles.pinLabel}>
                  {String.fromCharCode(65 + (index % 26))}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ImageBackground>
      ) : (
        <View style={[styles.map, styles.mapFallback]}>
          <Text style={styles.fallbackTitle}>Salon haritası</Text>
          <Text style={styles.caption}>
            Harita görseli için platform Maps servisi yapılandırılmalı.
            Salonları aşağıdaki konum kartlarından da seçebilirsin.
          </Text>
        </View>
      )}
      <View style={styles.pinKey}>
        {markers.map((shop, index) => (
          <TouchableOpacity
            key={shop.id}
            onPress={() => onSelect(shop)}
            style={[
              styles.keyItem,
              selectedId === shop.id && styles.keySelected,
            ]}
          >
            <Text style={styles.keyLetter}>
              {String.fromCharCode(65 + (index % 26))}
            </Text>
            <Text numberOfLines={1} style={styles.keyName}>
              {shop.name}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      <Text style={styles.caption}>
        Konumlar salon sahipleri tarafından eklenir. Yol tarifi Google Maps'te
        açılır.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 9 },
  map: {
    width: "100%",
    height: 245,
    borderRadius: 18,
    overflow: "hidden",
    backgroundColor: "#ECEBE4",
  },
  mapImage: { borderRadius: 18 },
  mapFallback: { alignItems: "center", justifyContent: "center", padding: 24 },
  fallbackTitle: {
    color: "#252A24",
    fontWeight: "800",
    fontSize: 16,
    marginBottom: 7,
  },
  caption: { color: "#777B72", fontSize: 10, lineHeight: 15 },
  pin: {
    position: "absolute",
    width: 30,
    height: 30,
    marginLeft: -15,
    marginTop: -15,
    backgroundColor: "#596B50",
    borderColor: "white",
    borderWidth: 2,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
  },
  pinSelected: { backgroundColor: "#243A5E", transform: [{ scale: 1.12 }] },
  pinLabel: { color: "white", fontSize: 11, fontWeight: "800" },
  pinKey: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  keyItem: {
    maxWidth: "48%",
    minWidth: 90,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 16,
    paddingHorizontal: 9,
    paddingVertical: 7,
    backgroundColor: "white",
    borderColor: "#E7E4DB",
    borderWidth: 1,
  },
  keySelected: { borderColor: "#596B50", backgroundColor: "#E9EDE5" },
  keyLetter: { color: "#596B50", fontWeight: "800", fontSize: 10 },
  keyName: { flexShrink: 1, color: "#252A24", fontWeight: "700", fontSize: 10 },
  empty: {
    borderRadius: 18,
    backgroundColor: "white",
    alignItems: "center",
    padding: 24,
  },
  emptyTitle: {
    color: "#252A24",
    fontWeight: "800",
    fontSize: 14,
    marginBottom: 5,
  },
});
