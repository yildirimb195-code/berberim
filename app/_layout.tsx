import "@/global.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import "react-native-reanimated";
import { Image, Platform, StyleSheet, View } from "react-native";
import "@/lib/_core/nativewind-pressable";
import { ThemeProvider } from "@/lib/theme-provider";
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
  SafeAreaProvider,
  initialWindowMetrics,
} from "react-native-safe-area-context";
import type { Metrics } from "react-native-safe-area-context";

import { trpc, createTRPCClient } from "@/lib/trpc";
import {
  initManusRuntime,
  subscribeSafeAreaInsets,
} from "@/lib/_core/manus-runtime";

const providerInitialMetrics: Metrics | undefined =
  initialWindowMetrics &&
  initialWindowMetrics.frame.width > 0 &&
  initialWindowMetrics.frame.height > 0
    ? {
        ...initialWindowMetrics,
        insets: {
          ...initialWindowMetrics.insets,
          top: Math.max(initialWindowMetrics.insets.top, 16),
          bottom: Math.max(initialWindowMetrics.insets.bottom, 12),
        },
      }
    : undefined;

export const unstable_settings = {
  anchor: "(tabs)",
};

export default function RootLayout() {
  const [safeAreaMetrics, setSafeAreaMetrics] = useState<Metrics>();
  const [showSplashOverlay, setShowSplashOverlay] = useState(true);

  // Initialize Manus runtime for cookie injection from parent container
  useEffect(() => {
    initManusRuntime();
  }, []);

  useEffect(() => {
    const timeout = setTimeout(() => setShowSplashOverlay(false), 1800);
    return () => clearTimeout(timeout);
  }, []);

  const handleSafeAreaUpdate = useCallback((metrics: Metrics) => {
    if (metrics.frame.width > 0 && metrics.frame.height > 0) {
      setSafeAreaMetrics(metrics);
    }
  }, []);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const unsubscribe = subscribeSafeAreaInsets(handleSafeAreaUpdate);
    return () => unsubscribe();
  }, [handleSafeAreaUpdate]);

  // Create clients once and reuse them
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            // Disable automatic refetching on window focus for mobile
            refetchOnWindowFocus: false,
            retry: false,
          },
        },
      }),
  );
  const [trpcClient] = useState(() => createTRPCClient());

  const content = (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <trpc.Provider client={trpcClient} queryClient={queryClient}>
          {/* Default to hiding native headers so raw route segments don't appear (e.g. "(tabs)", "products/[id]"). */}
          {/* If a screen needs the native header, explicitly enable it and set a human title via Stack.Screen options. */}
          {/* in order for ios apps tab switching to work properly, use presentation: "fullScreenModal" for login page, whenever you decide to use presentation: "modal*/}
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="oauth/callback" />
          </Stack>
          <StatusBar hidden={showSplashOverlay} style="auto" />
          {showSplashOverlay && (
            <View style={styles.splashOverlay}>
              <Image
                source={require("../assets/images/splash-kuaforum.png")}
                resizeMode="contain"
                style={styles.splashLogo}
                accessibilityLabel="Tarak ve makas logosu, KUAFÖRÜM"
              />
            </View>
          )}
        </trpc.Provider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );

  return (
    <ThemeProvider>
      <SafeAreaProvider initialMetrics={providerInitialMetrics}>
        {Platform.OS === "web" && safeAreaMetrics ? (
          <SafeAreaFrameContext.Provider value={safeAreaMetrics.frame}>
            <SafeAreaInsetsContext.Provider value={safeAreaMetrics.insets}>
              {content}
            </SafeAreaInsetsContext.Provider>
          </SafeAreaFrameContext.Provider>
        ) : (
          content
        )}
      </SafeAreaProvider>
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  splashOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F5F2EA",
    elevation: 10,
    zIndex: 10,
  },
  splashLogo: {
    width: "82%",
    maxWidth: 360,
    height: 440,
  },
});
