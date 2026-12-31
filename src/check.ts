import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { compile, pedalPartCatalog } from "@vessel-dsp/compiler";
import { ReferenceRuntime } from "@vessel-dsp/runtime";

export type CheckResult =
  | { ok: false; problems: string[]; stopped?: boolean }
  | { ok: true; outputPeakVolts: number; makesSound: boolean; finished: boolean; warnings: string[] };

const RATE = 48_000;
const BLOCK = 128;
/** A 100 mV sine at 440 Hz: about what a guitar pickup gives. */
const INPUT_VOLTS = 0.1;
const SECONDS = 0.6;
/** Under this at the output, a person hears nothing. */
const SILENT_VOLTS = 0.001;
/** A heavy circuit is slower than real time here: stop, and say the run was cut short. */
const MAX_MS = 15_000;
/**
 * The hard limit on a whole check. `MAX_MS` is only read between blocks of audio, and the compile reads no clock at all,
 * so the check runs in a process of its own, which is killed at this point.
 */
export const HARD_LIMIT_MS = 30_000;
/** The argument that makes the entry file run one check instead of the server. */
export const CHECK_ARG = "--check-circuit";
const HEAP_MB = 1024;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Compiles a `.vdsp` text with the engine the website plays it with, and runs a tone through it. */
function runCheck(source: string): CheckResult {
  let compiled: ReturnType<typeof compile>;
  try {
    compiled = compile(source, { registry: pedalPartCatalog });
  } catch (error) {
    return { ok: false, problems: [message(error)] };
  }
  if (compiled.status !== "ok") return { ok: false, problems: compiled.reasons.map((r) => r.reason) };
  try {
    const runtime = new ReferenceRuntime(compiled.program);
    runtime.prepare(RATE);
    const blocks = Math.ceil((SECONDS * RATE) / BLOCK);
    const started = Date.now();
    let peak = 0;
    let finished = true;
    for (let block = 0; block < blocks; block += 1) {
      if (Date.now() - started > MAX_MS) {
        finished = false;
        break;
      }
      const input = Float64Array.from(
        { length: BLOCK },
        (_, i) => INPUT_VOLTS * Math.sin((2 * Math.PI * 440 * (block * BLOCK + i)) / RATE),
      );
      const output = runtime.process(input);
      // The first half is the circuit settling after power-on, not its sound.
      if (block >= blocks / 2) for (const v of output) peak = Math.max(peak, Math.abs(v));
    }
    return {
      ok: true,
      outputPeakVolts: Number(peak.toPrecision(3)),
      makesSound: peak >= SILENT_VOLTS,
      finished,
      warnings: compiled.warnings.map((w) => w.detail),
    };
  } catch (error) {
    return { ok: false, problems: [message(error)] };
  }
}

/** `runCheck` in a child process, so that no circuit can stall or take down the server. */
export function checkCircuit(source: string, limitMs = HARD_LIMIT_MS): Promise<CheckResult> {
  // This file is bundled into `index.js`; run from source, the entry is `index.ts`.
  const entry = fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./index.ts" : "./index.js", import.meta.url));
  // The check needs no settings, so the child is not given the key.
  const { VESSEL_DSP_API_KEY: _key, ...env } = process.env;
  const child = spawn(process.execPath, [`--max-old-space-size=${HEAP_MB}`, entry, CHECK_ARG], {
    env,
    stdio: ["pipe", "pipe", "ignore"],
  });
  return new Promise((resolve) => {
    const failed = (problem: string) => resolve({ ok: false, stopped: true, problems: [problem] });
    let out = "";
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      child.kill("SIGKILL");
    }, limitMs);
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      out += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      failed(`It could not be started: ${error.message}`);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (late)
        return failed(
          `It did not finish within ${limitMs / 1000} seconds. The circuit is probably too large: simplify it, or try it on the website.`,
        );
      try {
        if (code !== 0) throw new Error();
        resolve(JSON.parse(out.slice(out.lastIndexOf("\n") + 1)) as CheckResult);
      } catch {
        failed("It ran out of memory or crashed. The circuit is probably too large: simplify it.");
      }
    });
    // A child that dies early closes the pipe: `close` reports it.
    child.stdin.on("error", () => {});
    child.stdin.end(source);
  });
}

/** The child's side: the circuit comes in on stdin, the result goes out as the last line of stdout. */
export async function serveCheck(): Promise<void> {
  // Should the server be killed, nothing is left to stop this process. A second thread does it, as this one may be busy.
  new Worker(`setTimeout(() => process.kill(process.pid, "SIGKILL"), ${HARD_LIMIT_MS + 5_000})`, { eval: true }).unref();
  let source = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) source += chunk;
  process.stdout.write(`\n${JSON.stringify(runCheck(source))}`);
}
