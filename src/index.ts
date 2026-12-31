#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readConfig, VesselApi } from "./api.js";
import { CHECK_ARG, serveCheck } from "./check.js";
import { createServer } from "./server.js";

async function serve() {
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
    version: string;
  };
  // stdout carries the protocol: anything for a person goes to stderr.
  await createServer(new VesselApi(readConfig(process.env)), version).connect(new StdioServerTransport());
}

try {
  await (process.argv[2] === CHECK_ARG ? serveCheck() : serve());
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
