import { describe, expect, test } from "bun:test";
import { parseInterchangeYamlWithTopology, serializeInterchangeYaml } from "@vessel-dsp/core";
import { describeDrawing, drawCircuit } from "../src/draw";
import { EXAMPLE } from "../src/guide";

const parse = parseInterchangeYamlWithTopology;
/** What is joined to what, without the ground symbols, which a drawing adds. */
const nets = (text: string) =>
  [...parse(text).connectivity.nodeMembers.values()]
    .map((pins) => pins.filter((p) => !p.componentId.startsWith("GND")).map((p) => `${p.componentId}:${p.terminalName}`).sort().join(" "))
    .filter((net) => net.includes(" "))
    .sort();

describe("a circuit without wires", () => {
  const { vdsp, drawing } = drawCircuit(EXAMPLE);

  test("is drawn, and is the same circuit", () => {
    expect(drawing).toBe("drawn");
    expect(parse(vdsp).document.wires.length).toBeGreaterThan(0);
    expect(nets(vdsp)).toEqual(nets(EXAMPLE));
  });

  test("is joined by its wires alone, so an edit on the website keeps it", () => {
    const bare = vdsp.replace(/^nodes:\n(?:[ -].*\n)*/m, "").replace(/^ +node: .*\n/gm, "");
    expect(parse(bare).connectivitySource).not.toBe("declared");
    expect(nets(bare)).toEqual(nets(EXAMPLE));
  });

  test("keeps what the file says beside the parts", () => {
    expect(parse(vdsp).document.metadata.name).toBe("One-transistor fuzz");
    expect(vdsp).toContain("bypass: none");
  });
});

test("a drawn circuit is sent as it is, and a part added to it is wired in", () => {
  const first = drawCircuit(EXAMPLE).vdsp;
  expect(drawCircuit(first)).toEqual({ vdsp: first, drawing: "as-sent" });

  const { document, connectivity } = parse(first);
  const base = connectivity.pinToNode.get("Q1:base");
  const added = first.replace(
    /^components:\n/m,
    `components:
  - id: C9
    kind: capacitor
    name: C9
    origin:
      x: -140
      y: 200
    rotation: 0
    flipped: false
    terminals:
      - name: a
        role: end
        node: ${base}
        position:
          x: -140
          y: 180
      - name: b
        role: end
        node: 0
        position:
          x: -140
          y: 220
    properties:
      Capacitance: "100p"
`,
  ).replace(/^nodes:\n(?:[ -].*\n)*/m, "");
  const again = drawCircuit(added);
  expect(again.drawing).toBe("drawn");
  expect(nets(again.vdsp).some((net) => net.includes("C9:a") && net.includes("Q1:base"))).toBe(true);
  const origins = new Map(parse(again.vdsp).document.components.map((c) => [c.id, c.origin]));
  for (const c of document.components) expect(origins.get(c.id)).toEqual(c.origin);
});

test("text that is no circuit is handed back, and the agent is told the schematic is not drawn", () => {
  const result = drawCircuit("not: a circuit");
  expect(result).toEqual({ vdsp: "not: a circuit", drawing: "failed" });
  expect(describeDrawing(result).join()).toContain("could not be drawn");
});

test("one pin left out of the nets does not cost the user the wires they drew", () => {
  const drawn = drawCircuit(EXAMPLE).vdsp;
  const before = parseInterchangeYamlWithTopology(drawn).document;
  const chip = before.components.find((c) => c.terminals.length >= 3) ?? before.components[0];
  // a part nobody joined yet
  const extra = { ...chip, id: "ZZ9", name: "ZZ9", origin: { x: 2000, y: 2000 } } as typeof before.components[number];
  const own = { ...extra, terminals: extra.terminals.map((t, i) => ({ ...t, position: { x: 2000 + i * 40, y: 2000 } })) };
  const withExtra = serializeInterchangeYaml({ ...before, components: [...before.components, own] });
  const after = parseInterchangeYamlWithTopology(drawCircuit(withExtra).vdsp).document;
  const ids = new Set(after.wires.map((w) => w.id));
  expect(before.wires.every((w) => ids.has(w.id))).toBe(true);
});
