import { Image, StyleSheet, Text, TouchableOpacity, View } from "react-native";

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

const ESRI_TILE_BASE =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile";

function latLonToTile(lat: number, lon: number, zoom: number) {
  const n = Math.pow(2, zoom);
  const x = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const y =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

export function ShopMap({ shops, selectedId, onSelect }: Props) {
  const activeShop = shops.find((s) => s.id === selectedId) ?? shops[0];
  const center = activeShop ?? { latitude: 40.888, longitude: 29.185 };
  const zoom = activeShop ? 14 : 13;
  const centerTile = latLonToTile(center.latitude, center.longitude, zoom);
  const tileX = Math.floor(centerTile.x);
  const tileY = Math.floor(centerTile.y);
  const offsetX = (centerTile.x - tileX) * 256;
  const offsetY = (centerTile.y - tileY) * 256;

  const tiles: Array<{ dx: number; dy: number; url: string }> = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      tiles.push({
        dx,
        dy,
        url: `${ESRI_TILE_BASE}/${zoom}/${tileY + dy}/${tileX + dx}`,
      });
    }
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.map}>
        <View
          style={[
            styles.tileGrid,
            {
              transform: [{ translateX: -offsetX }, { translateY: -offsetY }],
            },
          ]}
        >
          {tiles.map((t) => (
            <Image
              key={`${t.dx}_${t.dy}`}
              source={{ uri: t.url }}
              style={[
                styles.tile,
                {
                  left: (t.dx + 1) * 256,
                  top: (t.dy + 1) * 256,
                },
              ]}
            />
          ))}
        </View>

        {shops.map((shop, index) => {
          const shopTile = latLonToTile(shop.latitude, shop.longitude, zoom);
          const deltaPxX = (shopTile.x - centerTile.x) * 256;
          const deltaPxY = (shopTile.y - centerTile.y) * 256;

          if (Math.abs(deltaPxX) > 320 || Math.abs(deltaPxY) > 130) {
            return null;
          }

          return (
            <TouchableOpacity
              key={shop.id}
              accessibilityRole="button"
              accessibilityLabel={`${shop.name} salonunu seç`}
              onPress={() => onSelect(shop)}
              style={[
                styles.pin,
                {
                  left: "50%",
                  top: "50%",
                  transform: [
                    { translateX: deltaPxX - 15 },
                    { translateY: deltaPxY - 15 },
                    ...(selectedId === shop.id ? [{ scale: 1.15 }] : []),
                  ],
                },
                selectedId === shop.id && styles.pinSelected,
              ]}
            >
              <Text style={styles.pinLabel}>
                {String.fromCharCode(65 + (index % 26))}
              </Text>
            </TouchableOpacity>
          );
        })}

        {shops.length === 0 && (
          <View style={styles.emptyMapNotice}>
            <Text style={styles.emptyMapText}>
              Salon konumları burada görüntülenecek
            </Text>
          </View>
        )}

        <View style={styles.osmBadge}>
          <Text style={styles.osmBadgeText}>© Esri</Text>
        </View>
      </View>

      {shops.length > 0 && (
        <View style={styles.pinKey}>
          {shops.map((shop, index) => (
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
      )}

      <Text style={styles.caption}>
        Sources: Esri, HERE, Garmin, USGS, OpenStreetMap contributors and the
        GIS User Community.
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
    backgroundColor: "#E6E4DD",
    position: "relative",
  },
  tileGrid: {
    position: "absolute",
    left: "50%",
    top: "50%",
    marginLeft: -256,
    marginTop: -256,
    width: 768,
    height: 768,
  },
  tile: {
    position: "absolute",
    width: 256,
    height: 256,
  },
  pin: {
    position: "absolute",
    width: 30,
    height: 30,
    backgroundColor: "#596B50",
    borderColor: "white",
    borderWidth: 2,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 2 },
  },
  pinSelected: {
    backgroundColor: "#243A5E",
  },
  pinLabel: {
    color: "white",
    fontSize: 11,
    fontWeight: "800",
  },
  osmBadge: {
    position: "absolute",
    right: 8,
    bottom: 6,
    backgroundColor: "rgba(255,255,255,0.85)",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  emptyMapNotice: {
    position: "absolute",
    left: 12,
    right: 12,
    top: "45%",
    alignItems: "center",
  },
  emptyMapText: {
    color: "#252A24",
    backgroundColor: "rgba(255,255,255,0.9)",
    borderRadius: 12,
    overflow: "hidden",
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 11,
    fontWeight: "700",
  },
  osmBadgeText: {
    fontSize: 9,
    color: "#333",
    fontWeight: "600",
  },
  caption: {
    color: "#777B72",
    fontSize: 10,
    lineHeight: 15,
  },
  pinKey: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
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
  keySelected: {
    borderColor: "#596B50",
    backgroundColor: "#E9EDE5",
  },
  keyLetter: {
    color: "#596B50",
    fontWeight: "800",
    fontSize: 10,
  },
  keyName: {
    flexShrink: 1,
    color: "#252A24",
    fontWeight: "700",
    fontSize: 10,
  },
});
