const DEFAULT_API = "https://api.vesseldsp.com";
const DEFAULT_SITE = "https://vesseldsp.com";
/** The website that goes with each hosted API: the links the user is given have to lead to the account the key is from. */
const SITES: Record<string, string> = {
  [DEFAULT_API]: DEFAULT_SITE,
  "https://api-staging.vesseldsp.com": "https://staging.vesseldsp.com",
};

/** A link for the user. The mark tells the website's own statistics that an AI assistant gave it; it says nothing about the user. */
export const link = (site: string, path: string) => `${site}${path}?utm_source=mcp&utm_medium=ai-assistant`;

export const keyHelp = (site: string) => `To save projects, Vessel DSP needs an API key from the user's own account:
1. Create a free account: ${link(site, "/signup")}
2. Open Settings, then API keys: ${link(site, "/settings/api-keys")}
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
  details?: { limit?: number; problems?: string[]; warnings?: string[] };
}

const list = (title: string, lines: string[] | undefined) =>
  lines?.length ? [title, ...lines.map((line) => `- ${line}`)] : [];

/** What the check of a layout file found, for the agent to mend. */
export const describeLayout = (found: { problems?: string[]; warnings?: string[] }) => [
  ...list("Problems:", found.problems),
  ...list("Warnings:", found.warnings),
];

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
    case "stale_file":
      return say(
        "This file is not the version you started from, so nothing was saved. If you left out the hash, the file already " +
          "exists. Read it with get_layout_file, make your change to that version, and save with its hash. Do not undo what " +
          "the user changed.",
      );
    case "layout_problems":
      return say(
        ["Nothing was saved: the file has problems. Mend them and check again.", ...describeLayout(body?.details ?? {})].join("\n"),
      );
    case "unreadable_layout":
      return say(`The file cannot be read, and nothing was saved. ${body?.error ?? ""}\nget_layout_guide shows how each line is written.`);
    case "circuit_not_layable":
      return say(`No board can be made from this circuit yet: ${body?.error ?? "it does not read"}. Mend the circuit first.`);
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

export type BoardKind = "vero" | "perf" | "pcb";

/** What a board of a project has to hold, and an empty one to start from. */
export interface BoardParts {
  parts: { id: string; family: string; value: string | null; pins: string[]; extra?: Record<string, string> }[];
  pads: string[];
  nets: string[][];
  start: string;
}

export interface LayoutCheck {
  name: string;
  problems: string[];
  warnings: string[];
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const mineAt = (slug: string, rest = "") => `/agent/projects/${encodeURIComponent(slug)}${rest}`;
const fileAt = (slug: string, file: string, rest = "") => mineAt(slug, `/files/${encodeURIComponent(file)}${rest}`);

/** Each call names the tool it is for (`X-Vessel-Tool`), so that Vessel DSP can count how often a tool is used. */
export class VesselApi {
  constructor(
    readonly config: Config,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private async request<T>(tool: string | null, path: string, init: RequestInit = {}, signed = false): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    if (tool) headers.set("X-Vessel-Tool", tool);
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
    return this.request("search_projects", `/pedals?search=${encodeURIComponent(query)}&limit=${limit}`);
  }

  /** Public projects only: it is read without the key, so a private one is never handed to the agent. */
  project(username: string, slug: string): Promise<Project> {
    return this.request("get_project", `/users/${encodeURIComponent(username)}/pedal/${encodeURIComponent(slug)}`);
  }

  create(project: NewProject): Promise<Project> {
    return this.request("create_project", "/pedals", json("POST", { ...project, name: project.slug }), true);
  }

  mine(): Promise<MyProject[]> {
    return this.request("list_my_projects", "/agent/projects", {}, true);
  }

  /** `tool` is null when another tool reads the project for its own work, which is not a use of get_my_project. */
  myProject(
    slug: string,
    tool: "get_my_project" | null = "get_my_project",
  ): Promise<MyProject & { username: string; vdspSource: string; files: string[] }> {
    return this.request(tool, mineAt(slug), {}, true);
  }

  update(slug: string, vdspSource: string, baseRevision: string): Promise<{ changed: boolean }> {
    return this.request("update_project", mineAt(slug), json("PUT", { vdspSource, baseRevision }), true);
  }

  boardParts(slug: string, kind: BoardKind, onboard?: string): Promise<BoardParts> {
    const on = onboard === undefined ? "" : `&onboard=${encodeURIComponent(onboard)}`;
    return this.request("get_board_parts", mineAt(slug, `/board-parts?kind=${kind}${on}`), {}, true);
  }

  layoutFile(slug: string, file: string): Promise<{ name: string; text: string; hash: string }> {
    return this.request("get_layout_file", fileAt(slug, file), {}, true);
  }

  checkLayout(slug: string, file: string, text: string): Promise<LayoutCheck> {
    return this.request("check_layout_file", fileAt(slug, file, "/check"), json("POST", { text }), true);
  }

  saveLayout(
    slug: string,
    file: string,
    text: string,
    baseHash: string | null,
    draft: boolean,
  ): Promise<LayoutCheck & { username: string; slug: string; hash: string; created: boolean }> {
    return this.request("save_layout_file", fileAt(slug, file), json("PUT", { text, baseHash, draft }), true);
  }
}
