import { describe, expect, test } from "bun:test";
import { ApiError, readConfig, VesselApi } from "../src/api";

const KEY = "vdsp_test_key";
function fake(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}
const auth = (init?: RequestInit) => new Headers(init?.headers).get("authorization");

describe("settings", () => {
  test("the key is never sent over plain http, except to this computer", () => {
    expect(() => readConfig({ VESSEL_DSP_API_URL: "http://example.com" })).toThrow("https://");
    expect(readConfig({ VESSEL_DSP_API_URL: "http://localhost:8787/" }).apiUrl).toBe("http://localhost:8787");
    expect(readConfig({})).toEqual({ apiUrl: "https://api.vesseldsp.com", apiKey: null });
  });
});

describe("the API", () => {
  test("create sends the circuit with the key; the reads do not send it", async () => {
    const { calls, fetcher } = fake(200, { data: [] });
    const api = new VesselApi({ apiUrl: "https://api.test", apiKey: KEY }, fetcher);
    await api.create({ slug: "my-fuzz", vdspSource: "text", isPublic: false });
    await api.search("fuzz & co", 5);
    await api.project("ann", "a/b");
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.test/api/v1/pedals",
      "https://api.test/api/v1/pedals?q=fuzz%20%26%20co&limit=5",
      "https://api.test/api/v1/users/ann/pedal/a%2Fb",
    ]);
    expect(calls.map((c) => auth(c.init))).toEqual([`Bearer ${KEY}`, null, null]);
    expect(calls.every((c) => c.init.redirect === "error")).toBe(true);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      slug: "my-fuzz",
      name: "my-fuzz",
      vdspSource: "text",
      isPublic: false,
    });
  });

  test("a refusal keeps the API's own words, and a bad key says how to make one", async () => {
    const create = async (status: number, body: unknown) => {
      const api = new VesselApi({ apiUrl: "https://api.test", apiKey: KEY }, fake(status, body).fetcher);
      const error = await api.create({ slug: "a", vdspSource: "t", isPublic: true }).catch((e) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error.message).not.toContain(KEY);
      return error as ApiError;
    };
    expect(await create(409, { code: "slug_taken", error: "Taken." })).toMatchObject({
      code: "slug_taken",
      message: "Taken.",
    });
    expect((await create(403, { error: "Invalid token" })).message).toContain("/settings/api-keys");
  });
});
