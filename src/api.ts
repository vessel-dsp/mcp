const DEFAULT_API = "https://api.vesseldsp.com";
const DEFAULT_SITE = "https://vesseldsp.com";
/** The website that goes with each hosted API: the links the user is given have to lead to the account the key is from. */
const SITES: Record<string, string> = {
  [DEFAULT_API]: DEFAULT_SITE,
  "https://api-staging.vesseldsp.com": "https://staging.vesseldsp.com",
};

export const keyHelp = (site: string) => `To save projects, Vessel DSP needs an API key from the user's own account:
1. Create a free account: ${site}/signup
2. Open Settings, then API keys: ${site}/settings/api-keys
3. Create a key and put it in this MCP server's settings as VESSEL_DSP_API_KEY, then restart the server.
Ask the user to do this themselves. Do not ask them to paste the key into the chat.`;

export interface Config {
  apiUrl: string;
  siteUrl: string;
  apiKey: string | null;
}

const trimmed = (url: string | undefined) => url?.trim().replace(/\/+$/, "");

/** Reads the settings. The key is only ever sent over HTTPS, or to this machine. */
export function readConfig(env: Record<string, string | undefined>): Config {
  const apiUrl = trimmed(env.VESSEL_DSP_API_URL) || DEFAULT_API;
  const { protocol, hostname, origin } = new URL(apiUrl);
  if (protocol !== "https:" && !["localhost", "127.0.0.1"].includes(hostname))
    throw new Error("VESSEL_DSP_API_URL must start with https://");
  const siteUrl = SITES[origin] ?? (trimmed(env.VESSEL_DSP_SITE_URL) || DEFAULT_SITE);
  return { apiUrl, siteUrl, apiKey: env.VESSEL_DSP_API_KEY?.trim() || null };
}

/** "Retry-After" in words. The API sends whole seconds. */
function when(retryAfter: string | null): string {
  const seconds = Number(retryAfter);
  if (!retryAfter || !Number.isFinite(seconds) || seconds <= 0) return "later";
  if (seconds < 120) return `in ${Math.ceil(seconds)} seconds`;
  return `in ${Math.ceil(seconds / 60)} minutes`;
}

interface Refusal {
  code?: string;
  error?: string;
  details?: { limit?: number };
}

/** What the agent is told about a refusal: what happened and what to do next. */
function refusal(status: number, body: Refusal | null, retryAfter: string | null, signed: boolean, site: string) {
  const code = body?.code ?? (status === 429 ? "rate_limited" : undefined);
  const limit = body?.details?.limit;
  const badKey = `The API key was not accepted. It may be mistyped or revoked.\n${keyHelp(site)}`;
  const say = (text: string, as = code ?? "failed") => new ApiError(status, as, text);
  switch (code) {
    case "invalid_key":
      return say(badKey);
    case "key_not_allowed":
      return say(`An API key cannot do this. The user has to do it on the website: ${site}`);
    case "slug_taken":
      return say("The user already has a project with this name. Suggest another name and try again with it.");
    case "stale_base":
      return say(
        "The project was changed since you read it, so nothing was saved. Read it again with get_my_project, make your " +
          "change to that version, and save with its new revision. Do not undo what the user changed.",
      );
    case "rate_limited":
      return say(`Too many requests. Try again ${when(retryAfter)}.`);
    case "plan_required":
      return say(
        `The free plan keeps ${limit ?? 3} private projects, and they are all in use. Nothing was saved. ` +
          "This one can be saved as public, where anyone can see it, only if the user agrees: ask them first. " +
          "Never make it public without their yes.",
      );
    case "project_limit":
      return say(
        `The account holds as many projects as its plan allows${limit ? ` (${limit})` : ""}. Nothing was saved. ` +
          `The user can delete one or change plan on the website: ${site}`,
      );
  }
  if (signed && (status === 401 || (status === 403 && !code))) return say(badKey, "invalid_key");
  return say(body?.error ?? `Vessel DSP answered ${status}.`);
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface Project {
  username: string;
  slug: string;
  name: string;
  description: string | null;
  isPublic: boolean;
  tags: string[] | null;
  vdspSource: string;
}

export interface NewProject {
  slug: string;
  description?: string;
  tags?: string[];
  isPublic: boolean;
  vdspSource: string;
}

/** A project that one of the user's API keys made: the only ones a key reads and saves. */
export interface MyProject {
  slug: string;
  name: string;
  description: string | null;
  isPublic: boolean;
  revisionHash: string;
}

export class VesselApi {
  constructor(
    readonly config: Config,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private async request<T>(path: string, init: RequestInit = {}, signed = false): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    if (signed) {
      if (!this.config.apiKey) throw new ApiError(401, "no_key", keyHelp(this.config.siteUrl));
      headers.set("Authorization", `Bearer ${this.config.apiKey}`);
    }
    // `redirect: "error"`: the key goes to the address in the settings and nowhere else.
    const response = await this.fetcher(`${this.config.apiUrl}/api/v1${path}`, {
      ...init,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await response.json().catch(() => null)) as (Refusal & { data?: T }) | null;
    if (!response.ok || !body)
      throw refusal(response.status, body, response.headers.get("Retry-After"), signed, this.config.siteUrl);
    return body.data as T;
  }

  search(query: string, limit: number): Promise<Project[]> {
    return this.request(`/pedals?search=${encodeURIComponent(query)}&limit=${limit}`);
  }

  /** Public projects only: it is read without the key, so a private one is never handed to the agent. */
  project(username: string, slug: string): Promise<Project> {
    return this.request(
      `/users/${encodeURIComponent(username)}/pedal/${encodeURIComponent(slug)}`,
    );
  }

  create(project: NewProject): Promise<Project> {
    return this.request(
      "/pedals",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...project, name: project.slug }),
      },
      true,
    );
  }

  mine(): Promise<MyProject[]> {
    return this.request("/agent/projects", {}, true);
  }

  myProject(slug: string): Promise<MyProject & { username: string; vdspSource: string; files: string[] }> {
    return this.request(`/agent/projects/${encodeURIComponent(slug)}`, {}, true);
  }

  update(slug: string, vdspSource: string, baseRevision: string): Promise<{ changed: boolean }> {
    return this.request(
      `/agent/projects/${encodeURIComponent(slug)}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vdspSource, baseRevision }),
      },
      true,
    );
  }
}
