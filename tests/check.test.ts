import { describe, expect, test } from "bun:test";
import { checkCircuit } from "../src/check";
import { EXAMPLE, GUIDE } from "../src/guide";
import { describeCheck } from "../src/server";

describe("checkCircuit", () => {
  test("the guide's example plays, and is in the guide as written", () => {
    const result = checkCircuit(EXAMPLE);
    expect(result).toMatchObject({ ok: true, makesSound: true, finished: true });
    // A transistor stage: louder than the 0.1 V tone that went in.
    expect(result.ok && result.outputPeakVolts).toBeGreaterThan(0.3);
    expect(GUIDE).toContain(EXAMPLE);
  });

  test("a circuit whose output is cut off runs and is reported silent", () => {
    const cut = EXAMPLE.replace('Wipe: "0.5"', 'Wipe: "0"');
    expect(cut).not.toBe(EXAMPLE);
    const result = checkCircuit(cut);
    expect(result).toMatchObject({ ok: true, makesSound: false });
    expect(describeCheck(result)).toContain("silent");
  });

  test("text that is not a circuit is refused with a reason", () => {
    for (const text of ["", "hello", EXAMPLE.replace("  bypass: none\n", "")]) {
      const result = checkCircuit(text);
      expect(result.ok).toBe(false);
      expect(!result.ok && result.problems[0]?.length).toBeGreaterThan(0);
    }
  });
});
