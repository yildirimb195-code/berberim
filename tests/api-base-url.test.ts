import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-linking", () => ({ createURL: vi.fn() }));
const runtime = vi.hoisted(() => ({
  platform: "web",
  hostUri: "8081-preview.example.test",
}));
vi.mock("expo-constants", () => ({
  default: {
    get expoConfig() {
      return { hostUri: runtime.hostUri };
    },
  },
}));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return runtime.platform;
    },
  },
}));

import { getApiBaseUrl } from "../constants/oauth";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  runtime.platform = "web";
  runtime.hostUri = "8081-preview.example.test";
});

describe("getApiBaseUrl", () => {
  it("uses Expo Router's root-relative API path on web", () => {
    expect(getApiBaseUrl()).toBe("");
  });

  it("uses Expo's host URI for native API route requests", () => {
    runtime.platform = "ios";
    expect(getApiBaseUrl()).toBe("https://8081-preview.example.test");
  });

  it("uses the host URI's existing scheme and port when supplied", () => {
    runtime.platform = "android";
    runtime.hostUri = "http://localhost:8081";
    expect(getApiBaseUrl()).toBe("http://localhost:8081");
  });
});
