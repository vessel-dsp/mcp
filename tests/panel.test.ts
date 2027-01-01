import { expect, test } from "bun:test";
import { compile, pedalPartCatalog } from "@vessel-dsp/compiler";
import { parseInterchangeYaml } from "@vessel-dsp/core";
import { drawCircuit } from "../src/draw";
import { EXAMPLE } from "../src/guide";
import { declarePanel, describeAdded, describeUnnamed } from "../src/panel";
import { withSwitch } from "./switch";

const PANEL = EXAMPLE.slice(EXAMPLE.indexOf("controlGroups:"), EXAMPLE.indexOf("components:"));
const bare = drawCircuit(EXAMPLE.replace(PANEL, "")).vdsp;
const labels = (source: string) => {
  const compiled = compile(source, { registry: pedalPartCatalog });
  if (compiled.status !== "ok") throw new Error("does not compile");
  return compiled.program.controls.map((c) => [c.id, c.label]);
};

test("the guide's example has its panel, and is left as it is", () => {
  expect(PANEL).toContain("VOLUME");
  expect(declarePanel(EXAMPLE)).toEqual({ vdsp: EXAMPLE, added: [], unnamed: [] });
});

test("a knob nobody declared is declared and put in the control group, and the engine reads its label", () => {
  const panel = declarePanel(bare);
  expect(panel.added).toEqual(["VOLUME"]);
  expect(describeAdded(panel)[0]).toContain("VOLUME");
  const document = parseInterchangeYaml(panel.vdsp);
  expect(document.controlGroups?.[0]?.members?.map((m) => m.controlId)).toEqual(["VOLUME"]);
  expect(labels(bare)).toEqual([["VOLUME", null]]);
  expect(labels(panel.vdsp)).toEqual([["VOLUME", "VOLUME"]]);
  expect(declarePanel(panel.vdsp).added).toEqual([]);
});

test("a declared control in no group is put in one, with its own label", () => {
  const loose = EXAMPLE.replace(PANEL.slice(0, PANEL.indexOf("deviceInterface:")), "").replace("      groupId: controls\n", "");
  const panel = declarePanel(drawCircuit(loose).vdsp);
  expect(panel.added).toEqual(["VOLUME"]);
  expect(labels(panel.vdsp)).toEqual([["VOLUME", "Volume"]]);
});

test("a switch without a name is reported, and what the report asks for is enough", () => {
  const panel = declarePanel(withSwitch(EXAMPLE));
  expect(panel).toMatchObject({ added: [], unnamed: ["TONE_SW"] });
  const [fix = ""] = describeUnnamed(panel);
  expect(fix).toContain("groupId: controls");
  const fixed = withSwitch(EXAMPLE, '\n      ControlId: TONE_SW\n      Options: "Loud,Off"')
    .replace("        order: 0\n", "        order: 0\n      - controlId: TONE_SW\n        order: 1\n")
    .replace("      groupId: controls\n", '      groupId: controls\n    - id: TONE_SW\n      label: "Mute"\n      kind: switch\n      role: control\n      groupId: controls\n');
  expect(declarePanel(fixed)).toEqual({ vdsp: fixed, added: [], unnamed: [] });
  expect(labels(fixed)).toContainEqual(["TONE_SW", "Mute"]);
});

test("text that is no circuit is handed back", () => {
  expect(declarePanel("hello")).toEqual({ vdsp: "hello", added: [], unnamed: [] });
});
