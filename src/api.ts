export const SITE = "https://vesseldsp.com";
const DEFAULT_API = "https://api.vesseldsp.com";

export const KEY_HELP = `To save projects, Vessel DSP needs an API key from the user's own account:
1. Create a free account: ${SITE}/signup
2. Open Settings, then API keys: ${SITE}/settings/api-keys
3. Create a key and put it in this MCP server's settings as VESSEL_DSP_API_KEY, then restart the server.
Ask the user to do this themselves. Do not ask them to paste the key into the chat.`;

export interface Config {
  apiUrl: string;
  apiKey: string | null;
}

/** Reads the settings. The key is only ever sent over HTTPS, or to this machine. */
export function readConfig(env: Record<string, string | undefined>): Config {
  const apiUrl = (env.VESSEL_DSP_API_URL?.trim() || DEFAULT_API).replace(/\/+$/, "");
  const { protocol, hostname } = new URL(apiUrl);
  if (protocol !== "https:" && !["localhost", "127.0.0.1"].includes(hostname))
    throw new Error("VESSEL_DSP_API_URL must start with https://");
  return { apiUrl, apiKey: env.VESSEL_DSP_API_KEY?.trim() || null };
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

export class VesselApi {
  constructor(
    readonly config: Config,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private async request<T>(path: string, init: RequestInit = {}, signed = false): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    if (signed) {
      if (!this.config.apiKey) throw new ApiError(401, "no_key", KEY_HELP);
      headers.set("Authorization", `Bearer ${this.config.apiKey}`);
    }
    // `redirect: "error"`: the key goes to the address in the settings and nowhere else.
    const response = await this.fetcher(`${this.config.apiUrl}/api/v1${path}`, {
      ...init,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await response.json().catch(() => null)) as {
      data?: T;
      code?: string;
      error?: string;
    } | null;
    if (!response.ok || !body) {
      if (signed && (response.status === 401 || (response.status === 403 && !body?.code)))
        throw new ApiError(response.status, "bad_key", `The API key was not accepted.\n${KEY_HELP}`);
      throw new ApiError(
        response.status,
        body?.code ?? "failed",
        body?.error ?? `Vessel DSP answered ${response.status}.`,
      );
    }
    return body.data as T;
  }

  search(query: string, limit: number): Promise<Project[]> {
    return this.request(`/pedals?q=${encodeURIComponent(query)}&limit=${limit}`);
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
}
