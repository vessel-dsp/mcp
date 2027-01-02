import { describe, expect, test } from "bun:test";
import { ApiError, readConfig, VesselApi } from "../src/api";

const KEY = "vdsp_test_key";
function fake(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}
const CONFIG = { apiUrl: "https://api.test", siteUrl: "https://site.test", apiKey: KEY };
const auth = (init?: RequestInit) => new Headers(init?.headers).get("authorization");

describe("settings", () => {
  test("the key is never sent over plain http, except to this computer", () => {
    expect(() => readConfig({ VESSEL_DSP_API_URL: "http://example.com" })).toThrow("https://");
    expect(readConfig({ VESSEL_DSP_API_URL: "http://localhost:8787/" }).apiUrl).toBe("http://localhost:8787");
    expect(readConfig({})).toEqual({
      apiUrl: "https://api.vesseldsp.com",
      siteUrl: "https://vesseldsp.com",
      apiKey: null,
    });
  });

  test("the links follow the API the server points at", () => {
    const site = (api?: string, own?: string) =>
      readConfig({ VESSEL_DSP_API_URL: api, VESSEL_DSP_SITE_URL: own }).siteUrl;
    expect(site("https://api.vesseldsp.com/", "https://other.test")).toBe("https://vesseldsp.com");
    expect(site("https://api-staging.vesseldsp.com", "https://other.test")).toBe("https://staging.vesseldsp.com");
    expect(site("http://localhost:8787", "http://localhost:3000/")).toBe("http://localhost:3000");
    expect(site("http://localhost:8787")).toBe("https://vesseldsp.com");
  });
});

describe("the API", () => {
  test("create sends the circuit with the key; the reads do not send it", async () => {
    const { calls, fetcher } = fake(200, { data: [] });
    const api = new VesselApi(CONFIG, fetcher);
    await api.create({ slug: "my-fuzz", vdspSource: "text", isPublic: false });
    await api.search("fuzz & co", 5);
    await api.project("ann", "a/b");
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.test/api/v1/pedals",
      "https://api.test/api/v1/pedals?search=fuzz%20%26%20co&limit=5",
      "https://api.test/api/v1/users/ann/pedal/a%2Fb",
    ]);
    expect(calls.map((c) => auth(c.init))).toEqual([`Bearer ${KEY}`, null, null]);
    expect(calls.map((c) => new Headers(c.init.headers).get("x-vessel-tool"))).toEqual([
      "create_project",
      "search_projects",
      "get_project",
    ]);
    expect(calls.every((c) => c.init.redirect === "error")).toBe(true);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      slug: "my-fuzz",
      name: "my-fuzz",
      vdspSource: "text",
      isPublic: false,
    });
  });

  test("each refusal says what to do next, and never holds the key", async () => {
    const create = async (status: number, body: unknown, headers?: Record<string, string>) => {
      const api = new VesselApi(CONFIG, fake(status, body, headers).fetcher);
      const error = await api.create({ slug: "a", vdspSource: "t", isPublic: false }).catch((e) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error.message).not.toContain(KEY);
      return (error as ApiError).message;
    };
    expect(await create(401, { code: "invalid_key" })).toContain("https://site.test/settings/api-keys");
    expect(await create(401, { error: "Invalid token" })).toContain("https://site.test/settings/api-keys");
    expect(await create(403, { code: "key_not_allowed" })).toContain("An API key cannot do this");
    expect(await create(409, { code: "slug_taken" })).toContain("Suggest another name");
    expect(await create(429, { code: "rate_limited" }, { "Retry-After": "30" })).toContain("in 30 seconds");
    expect(await create(429, { code: "rate_limited" }, { "Retry-After": "1800" })).toContain("in 30 minutes");
    expect(await create(429, null)).toContain("Try again later");
    const plan = await create(403, { code: "plan_required", details: { limit: 3, used: 3 } });
    expect(plan).toContain("3 private projects");
    expect(plan).toContain("only if the user agrees");
    expect(await create(403, { code: "project_limit", details: { limit: 50 } })).toContain("(50)");
    expect(await create(409, { code: "stale_file" })).toContain("get_layout_file");
    const wrong = await create(422, { code: "layout_problems", details: { problems: ["R1 is missing"], warnings: ["W"] } });
    expect(wrong).toContain("Problems:\n- R1 is missing\nWarnings:\n- W");
    expect(await create(422, { code: "unreadable_layout", error: "Line 3: no." })).toContain("Line 3: no.");
    expect(await create(422, { code: "circuit_not_layable", error: "empty" })).toContain("yet: empty.");
    expect(await create(413, { code: "source_too_large", error: "Too big." })).toBe("Too big.");
  });
});
