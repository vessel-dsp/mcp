import { compile, pedalPartCatalog } from "@vessel-dsp/compiler";
import { ReferenceRuntime } from "@vessel-dsp/runtime";

export type CheckResult =
  | { ok: false; problems: string[] }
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

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Compiles a `.vdsp` text with the engine the website plays it with, and runs a tone through it. */
export function checkCircuit(source: string): CheckResult {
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
