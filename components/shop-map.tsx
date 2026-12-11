import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import WebView, { type WebViewMessageEvent } from "react-native-webview";

const webMapStyle: CSSProperties = {
  display: "block",
  width: "100%",
  height: "100%",
  border: 0,
};

type ShopBarber = {
  id: number;
  name: string;
  title: string | null;
};

type ShopPin = {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  barbers?: ShopBarber[];
};

type Coordinates = { latitude: number; longitude: number };

type Props = {
  shops: ShopPin[];
  selectedId?: number | null;
  userLocation?: Coordinates | null;
  onSelect: (shop: ShopPin) => void;
  editable?: boolean;
  onCoordinatesChange?: (coordinates: Coordinates) => void;
  onSelectBarber?: (
    shop: ShopPin,
    barber: { id: number; name: string },
  ) => void;
  compact?: boolean;
};

function serializeForScript(value: unknown) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function createLeafletDocument(
  shops: ShopPin[],
  center: Coordinates,
  userLocation: Coordinates | null,
  editable: boolean,
) {
  const shopData = serializeForScript(shops);
  const mapCenter =
    editable && shops[0]
      ? { latitude: shops[0].latitude, longitude: shops[0].longitude }
      : center;
  const initialCenter = serializeForScript([
    mapCenter.latitude,
    mapCenter.longitude,
  ]);
  const userLocationData = serializeForScript(userLocation);
  const initialZoom = editable || userLocation ? 14 : 5;

  return `<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
    <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
    <style>
      html, body, #map { width: 100%; height: 100%; margin: 0; padding: 0; }
      body { overflow: hidden; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      .leaflet-container { background: #e6e4dd; }
      .shop-marker-wrap { background: transparent; border: 0; }
      .shop-marker {
        display: flex; width: 30px; height: 30px; align-items: center; justify-content: center;
        border: 2px solid #fff; border-radius: 50%; background: #596b50; color: #fff;
        box-shadow: 0 2px 6px rgba(0,0,0,.35); font-size: 11px; font-weight: 800;
      }
      .shop-marker.selected { background: #243a5e; transform: scale(1.12); }
      .user-location-icon { background: transparent; border: 0; }
      .user-location-halo {
        position: relative; width: 30px; height: 30px; border-radius: 50%;
        background: rgba(37,99,235,.16);
      }
      .user-location-halo::before {
        content: ""; position: absolute; inset: -4px; border-radius: 50%;
        background: rgba(37,99,235,.22); animation: location-pulse 1.8s ease-out infinite;
      }
      .user-location-dot {
        position: absolute; top: 7px; left: 7px; width: 16px; height: 16px;
        border: 3px solid #fff; border-radius: 50%; background: #2563EB;
        box-shadow: 0 1px 5px rgba(0,0,0,.4);
      }
      @keyframes location-pulse {
        0% { transform: scale(.65); opacity: .8; }
        100% { transform: scale(1.55); opacity: 0; }
      }
      .shop-popup { min-width: 150px; color: #252a24; }
      .shop-popup-title { display: block; margin-bottom: 7px; font-size: 14px; font-weight: 800; }
      .barber-list { display: flex; flex-direction: column; gap: 5px; }
      .barber-row {
        width: 100%; padding: 5px 7px; border: 0; border-radius: 7px; background: #e9ede5;
        color: #40563a; text-align: left; font: inherit; font-size: 12px; font-weight: 700;
      }
      .empty-barbers { color: #777b72; font-size: 11px; }
      .leaflet-popup-content { margin: 11px 13px; }
    </style>
  </head>
  <body>
    <div id="map"></div>
    <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
    <script>
      (function () {
        var shops = ${shopData};
        var center = ${initialCenter};
        var userLocation = ${userLocationData};
        var markers = {};
        var map = L.map("map", {
          center: center,
          zoom: ${initialZoom},
          zoomControl: true,
          dragging: true,
          touchZoom: true,
          scrollWheelZoom: false
        });

        L.tileLayer(
          "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
          {
            maxZoom: 19,
            attribution: "Tiles &copy; Esri, HERE, Garmin, USGS, and the GIS User Community"
          }
        ).addTo(map);

        function sendMessage(message) {
          var data = JSON.stringify(message);
          if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
            window.ReactNativeWebView.postMessage(data);
          } else if (window.parent !== window) {
            window.parent.postMessage(data, "*");
          }
        }

        function sendCoordinates(point) {
          sendMessage({
            type: "coordinates",
            latitude: point.lat,
            longitude: point.lng
          });
        }

        function markerIcon(index, selected) {
          var label = String.fromCharCode(65 + (index % 26));
          return L.divIcon({
            className: "shop-marker-wrap",
            html: '<div class="shop-marker' + (selected ? ' selected' : '') + '">' + label + '</div>',
            iconSize: [34, 34],
            iconAnchor: [17, 17]
          });
        }

        function escapeHtml(value) {
          return String(value).replace(/[&<>"']/g, function (character) {
            return {
              "&": "&amp;",
              "<": "&lt;",
              ">": "&gt;",
              '"': "&quot;",
              "'": "&#39;"
            }[character];
          });
        }

        function popupContent(shop) {
          var barberRows = (shop.barbers || []).map(function (barber) {
            return '<button class="barber-row" type="button" data-shop-id="' +
              Number(shop.id) + '" data-barber-id="' + Number(barber.id) +
              '">└ ✂️ ' + escapeHtml(barber.name) + '</button>';
          }).join("");
          return '<div class="shop-popup"><strong class="shop-popup-title">' +
            escapeHtml(shop.name) + '</strong>' +
            (barberRows
              ? '<div class="barber-list">' + barberRows + '</div>'
              : '<div class="empty-barbers">Henüz usta eklenmemiş.</div>') +
            '</div>';
        }

        var editableMarker = null;
        shops.forEach(function (shop, index) {
          var marker = L.marker([shop.latitude, shop.longitude], {
            icon: markerIcon(index, false),
            draggable: ${editable}
          }).addTo(map);
          if (${editable}) {
            editableMarker = marker;
            marker.on("dragend", function (event) {
              sendCoordinates(event.target.getLatLng());
            });
          }
          if (!${editable}) marker.bindPopup(popupContent(shop));
          marker.on("click", function (event) {
            if (${editable}) {
              L.DomEvent.stopPropagation(event);
              sendCoordinates(marker.getLatLng());
            } else {
              sendMessage({ type: "shop", shopId: Number(shop.id) });
            }
          });
          markers[String(shop.id)] = { marker: marker, index: index };
        });

        if (${editable}) {
          map.on("click", function (event) {
            if (!editableMarker) return;
            editableMarker.setLatLng(event.latlng);
            sendCoordinates(event.latlng);
          });
        }

        if (userLocation) {
          var userLatLng = [userLocation.latitude, userLocation.longitude];
          L.circleMarker(userLatLng, {
            radius: 21,
            color: "#2563EB",
            weight: 1,
            opacity: 0.28,
            fillColor: "#2563EB",
            fillOpacity: 0.16,
            interactive: false
          }).addTo(map);
          L.marker(userLatLng, {
            icon: L.divIcon({
              className: "user-location-icon",
              html: '<div class="user-location-halo"><span class="user-location-dot"></span></div>',
              iconSize: [30, 30],
              iconAnchor: [15, 15]
            }),
            interactive: false,
            zIndexOffset: 1000
          }).addTo(map);
          map.setView(userLatLng, 14);
        }

        document.addEventListener("click", function (event) {
          var target = event.target instanceof Element
            ? event.target.closest("[data-barber-id]")
            : null;
          if (!target) return;
          event.preventDefault();
          event.stopPropagation();
          sendMessage({
            type: "barber",
            shopId: Number(target.getAttribute("data-shop-id")),
            barberId: Number(target.getAttribute("data-barber-id"))
          });
        }, true);

        window.berberimSelectShop = function (shopId) {
          Object.keys(markers).forEach(function (id) {
            var entry = markers[id];
            entry.marker.setIcon(markerIcon(entry.index, Number(id) === Number(shopId)));
          });
          var selected = markers[String(shopId)];
          if (shopId === null || shopId === undefined || !selected) {
            map.closePopup();
            return;
          }
          map.setView(selected.marker.getLatLng(), Math.max(map.getZoom(), 14), {
            animate: true
          });
          selected.marker.openPopup();
        };

        window.addEventListener("message", function (event) {
          try {
            var message = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
            if (message && message.type === "syncShop") {
              window.berberimSelectShop(message.shopId);
            }
          } catch (_) {}
        });

        window.addEventListener("resize", function () {
          map.invalidateSize();
        });
        setTimeout(function () { map.invalidateSize(); }, 100);
      })();
    </script>
  </body>
</html>`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function ShopMap({
  shops,
  selectedId,
  userLocation = null,
  onSelect,
  editable = false,
  onCoordinatesChange,
  onSelectBarber,
  compact = false,
}: Props) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const center = useMemo(
    () => userLocation ?? { latitude: 39, longitude: 35.2 },
    [userLocation],
  );
  const html = useMemo(
    () => createLeafletDocument(shops, center, userLocation, editable),
    [shops, center, userLocation, editable],
  );
  const selectBarber = useCallback(
    (shop: ShopPin, barber: Pick<ShopBarber, "id" | "name">) => {
      if (onSelectBarber) onSelectBarber(shop, barber);
      else onSelect(shop);
      setIsFullscreen(false);
    },
    [onSelect, onSelectBarber],
  );
  const renderMap = (fullscreen: boolean) => (
    <View
      style={[
        styles.map,
        compact && styles.compactMap,
        fullscreen && styles.fullscreenMap,
      ]}
    >
      <LeafletCanvas
        key={fullscreen ? "fullscreen" : "inline"}
        html={html}
        shops={shops}
        selectedId={selectedId}
        editable={editable}
        onSelect={onSelect}
        onCoordinatesChange={onCoordinatesChange}
        onSelectBarber={selectBarber}
      />
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={fullscreen ? "Haritayı küçült" : "Tam ekran harita"}
        onPress={() => setIsFullscreen(!fullscreen)}
        style={[
          styles.fullscreenButton,
          fullscreen && styles.fullscreenCloseButton,
        ]}
      >
        <Text style={styles.fullscreenButtonText}>
          {fullscreen ? "Küçült ✕" : "Tam Ekran ⤢"}
        </Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <View style={styles.wrap}>
      {renderMap(false)}

      <Modal
        visible={isFullscreen}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setIsFullscreen(false)}
      >
        {isFullscreen && (
          <View style={styles.fullscreenContainer}>{renderMap(true)}</View>
        )}
      </Modal>
    </View>
  );
}

function LeafletCanvas({
  html,
  shops,
  selectedId,
  editable,
  onSelect,
  onCoordinatesChange,
  onSelectBarber,
}: {
  html: string;
  shops: ShopPin[];
  selectedId?: number | null;
  editable: boolean;
  onSelect: Props["onSelect"];
  onCoordinatesChange?: Props["onCoordinatesChange"];
  onSelectBarber?: Props["onSelectBarber"];
}) {
  const webViewRef = useRef<WebView<object>>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const handleMessageData = useCallback(
    (data: string) => {
      let message: unknown;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (!isRecord(message)) return;
      if (
        message.type === "coordinates" &&
        typeof message.latitude === "number" &&
        Number.isFinite(message.latitude) &&
        message.latitude >= -90 &&
        message.latitude <= 90 &&
        typeof message.longitude === "number" &&
        Number.isFinite(message.longitude) &&
        message.longitude >= -180 &&
        message.longitude <= 180
      ) {
        onCoordinatesChange?.({
          latitude: message.latitude,
          longitude: message.longitude,
        });
        return;
      }
      if (
        typeof message.shopId !== "number" ||
        !Number.isInteger(message.shopId)
      ) {
        return;
      }
      const shop = shops.find((item) => item.id === message.shopId);
      if (!shop) return;
      if (message.type === "shop") {
        onSelect(shop);
        return;
      }
      if (
        message.type === "barber" &&
        typeof message.barberId === "number" &&
        shop.barbers?.some((barber) => barber.id === message.barberId)
      ) {
        const barber = shop.barbers.find(
          (item) => item.id === message.barberId,
        );
        if (barber && onSelectBarber)
          onSelectBarber(shop, { id: barber.id, name: barber.name });
        else onSelect(shop);
      }
    },
    [onCoordinatesChange, onSelect, onSelectBarber, shops],
  );
  const handleWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => handleMessageData(event.nativeEvent.data),
    [handleMessageData],
  );
  const syncSelectedShop = useCallback(() => {
    if (editable) return;
    const shopId = selectedId ?? null;
    if (Platform.OS === "web") {
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ type: "syncShop", shopId }),
        "*",
      );
      return;
    }
    webViewRef.current?.injectJavaScript(
      `window.berberimSelectShop(${JSON.stringify(shopId)}); true;`,
    );
  }, [editable, selectedId]);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const onWindowMessage = (event: MessageEvent) => {
      if (
        event.source !== iframeRef.current?.contentWindow ||
        typeof event.data !== "string"
      ) {
        return;
      }
      handleMessageData(event.data);
    };
    window.addEventListener("message", onWindowMessage);
    return () => window.removeEventListener("message", onWindowMessage);
  }, [handleMessageData]);

  useEffect(() => {
    syncSelectedShop();
  }, [syncSelectedShop]);

  if (Platform.OS === "web") {
    return (
      <iframe
        ref={iframeRef}
        title="Salon konumları haritası"
        srcDoc={html}
        onLoad={syncSelectedShop}
        style={webMapStyle}
      />
    );
  }
  return (
    <WebView<object>
      ref={webViewRef}
      source={{ html }}
      javaScriptEnabled
      domStorageEnabled
      scrollEnabled={false}
      bounces={false}
      onMessage={handleWebViewMessage}
      onLoadEnd={syncSelectedShop}
      style={styles.nativeMap}
    />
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
  compactMap: { height: 145 },
  fullscreenMap: {
    flex: 1,
    height: undefined,
    borderRadius: 0,
  },
  fullscreenContainer: { flex: 1, backgroundColor: "#E6E4DD" },
  nativeMap: { flex: 1, backgroundColor: "transparent" },
  fullscreenButton: {
    position: "absolute",
    top: 12,
    right: 12,
    zIndex: 2,
    backgroundColor: "rgba(255,255,255,0.95)",
    borderRadius: 18,
    paddingHorizontal: 13,
    paddingVertical: 9,
    elevation: 4,
  },
  fullscreenCloseButton: { top: 48 },
  fullscreenButtonText: {
    color: "#252A24",
    fontSize: 13,
    fontWeight: "700",
  },
});
