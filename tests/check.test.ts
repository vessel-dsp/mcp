import { describe, expect, test } from "bun:test";
import { checkCircuit } from "../src/check";
import { EXAMPLE, GUIDE } from "../src/guide";
import { describeCheck } from "../src/server";
import { heavyCircuit } from "./heavy";

describe("checkCircuit", () => {
  test("the guide's example plays, and is in the guide as written", async () => {
    const result = await checkCircuit(EXAMPLE);
    expect(result).toMatchObject({ ok: true, makesSound: true, finished: true });
    // A transistor stage: louder than the 0.1 V tone that went in.
    expect(result.ok && result.outputPeakVolts).toBeGreaterThan(0.3);
    expect(GUIDE).toContain(EXAMPLE);
  });

  test("a circuit whose output is cut off runs and is reported silent", async () => {
    const cut = EXAMPLE.replace('Wipe: "0.5"', 'Wipe: "0"');
    expect(cut).not.toBe(EXAMPLE);
    const result = await checkCircuit(cut);
    expect(result).toMatchObject({ ok: true, makesSound: false });
    expect(describeCheck(result)).toContain("silent");
  });

  test("text that is not a circuit is refused with a reason", async () => {
    for (const text of ["", "hello", EXAMPLE.replace("  bypass: none\n", "")]) {
      const result = await checkCircuit(text);
      expect(result.ok).toBe(false);
      expect(!result.ok && result.problems[0]?.length).toBeGreaterThan(0);
    }
  });

  test("a check that runs past the hard limit is killed and says so", async () => {
    const started = Date.now();
    // Far more work than the limit allows: it takes over 10 s when left to run.
    const result = await checkCircuit(heavyCircuit(200), 1_500);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(result).toMatchObject({ ok: false, stopped: true });
    expect(describeCheck(result)).toContain("did not finish within 1.5 seconds");
  }, 10_000);
});
