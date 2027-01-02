import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { EXAMPLE } from "../src/guide";

/** What `npm publish` would ship: packed, installed in an empty folder, and its command run by Node. */
const root = new URL("..", import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), "vessel-dsp-mcp-pack-"));
const created: unknown[] = [];
const api = Bun.serve({
  port: 0,
  async fetch(request) {
    const body = (await request.json()) as Record<string, unknown>;
    created.push(body.slug);
    return Response.json({ success: true, data: { ...body, username: "ann" } }, { status: 201 });
  },
});
const client = new Client({ name: "test", version: "0" });
afterAll(async () => {
  await client.close();
  api.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

function run(command: string[], cwd: string) {
  const done = Bun.spawnSync(command, { cwd });
  if (done.exitCode !== 0) throw new Error(`${command.join(" ")}: ${done.stderr.toString()}`);
}

test("the packed package installs and works on its own", async () => {
  // `prepack` builds first.
  run(["npm", "pack", "--pack-destination", dir], root);
  const tarball = readdirSync(dir).find((name) => name.endsWith(".tgz"));
  writeFileSync(join(dir, "package.json"), "{}");
  // Offline: the bundle must need nothing from the registry.
  run(["npm", "install", "--offline", "--no-audit", "--no-fund", `./${tarball}`], dir);

  await client.connect(
    new StdioClientTransport({
      command: "node",
      args: [join(dir, "node_modules/.bin/vessel-dsp-mcp")],
      cwd: dir,
      env: {
        PATH: process.env.PATH ?? "",
        VESSEL_DSP_API_URL: `http://localhost:${api.port}`,
        VESSEL_DSP_API_KEY: "vdsp_k",
      },
    }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return (result.content as { text: string }[])[0]?.text ?? "";
  };
  expect(await call("get_started")).toContain("An API key is set.");
  expect(await call("check_circuit", { vdsp: EXAMPLE })).toContain("The circuit runs.");
  expect(await call("create_project", { slug: "my-fuzz", vdsp: EXAMPLE })).toContain(
    "https://vesseldsp.com/ann/my-fuzz",
  );
  expect(created).toEqual(["my-fuzz"]);
}, 60_000);

test("the registry listing names the release it is for", async () => {
  const [pkg, listing] = await Promise.all(["package.json", "server.json"].map((f) => Bun.file(new URL(`../${f}`, import.meta.url)).json()));
  expect(listing.name).toBe(pkg.mcpName);
  // A test version (0.6.0-rc.1) is on npm's `next` tag only: the listing stays on the released one.
  const released = pkg.version.includes("-") ? listing.version : pkg.version;
  expect(listing.version).not.toContain("-");
  expect([listing.version, listing.packages[0].version]).toEqual([released, released]);
  expect(listing.packages[0].identifier).toBe(pkg.name);
  expect(listing.description.length).toBeLessThanOrEqual(100);
});
