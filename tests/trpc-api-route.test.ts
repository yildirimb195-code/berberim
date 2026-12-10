import { describe, expect, it } from "vitest";
import { GET } from "../app/api/trpc/[trpc]+api";

describe("Expo Router tRPC API route", () => {
  it("serves appRouter procedures through the Expo request handler", async () => {
    const request = new Request(
      "http://localhost:8081/api/trpc/auth.me?batch=1",
    );

    const response = await GET(request);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body[0].result.data.json).toBeNull();
  });
});
