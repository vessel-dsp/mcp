/** What an agent needs to write a `.vdsp` file. The example is compiled and played in the tests. */
export const EXAMPLE = `schema: circuit-interchange/v3
audio:
  input: IN
  output: OUT
  bypass: none
metadata:
  name: "One-transistor fuzz"
  description: "A 2N3904 with feedback bias. Loud and simple."
source:
  format: vdsp
controlGroups:
  - id: controls
    name: Controls
    role: panel
    members:
      - controlId: VOLUME
        order: 0
deviceInterface:
  controls:
    - id: VOLUME
      label: "Volume"
      kind: knob
      role: control
      groupId: controls
components:
${[
  part("IN", "jack", -300, 80, [["tip", "tip", "in", 0, -20], ["sleeve", "sleeve", "gnd", 0, 20]], { Role: "input" }),
  part("VCC", "rail", 0, -60, [["terminal", "positive", "vcc", 0, 0]], { Voltage: "9 V" }),
  part("C1", "capacitor", -200, 60, [["a", "end", "in", -20, 0], ["b", "end", "base", 20, 0]], { Capacitance: "100n" }),
  part("R1", "resistor", -60, 40, [["a", "end", "coll", 0, -20], ["b", "end", "base", 0, 20]], { Resistance: "470k" }),
  part("R2", "resistor", 0, 0, [["a", "end", "vcc", 0, -20], ["b", "end", "coll", 0, 20]], { Resistance: "10k" }),
  part("Q1", "bjt", 0, 80, [["collector", "collector", "coll", 0, -20], ["base", "base", "base", -20, 0], ["emitter", "emitter", "gnd", 0, 20]], { PartNumber: "2N3904", Polarity: "npn" }),
  part("C2", "capacitor", 100, 60, [["a", "end", "coll", -20, 0], ["b", "end", "hot", 20, 0]], { Capacitance: "100n" }),
  part("VOLUME", "potentiometer", 200, 80, [["a", "end", "hot", 0, -20], ["wiper", "wiper", "out", 20, 0], ["b", "end", "gnd", 0, 20]], { Resistance: "100k", Taper: "logarithmic", Wipe: "0.5" }),
  part("OUT", "jack", 300, 80, [["tip", "tip", "out", 0, -20], ["sleeve", "sleeve", "gnd", 0, 20]], { Role: "output" }),
  part("GND", "ground", 0, 160, [["terminal", "ground", "gnd", 0, 0]], {}),
].join("\n")}
`;

type Pin = [name: string, role: string, net: string, dx: number, dy: number];

function part(id: string, kind: string, x: number, y: number, pins: Pin[], properties: Record<string, string>): string {
  const nets = ["gnd", "in", "vcc", "base", "coll", "hot", "out"];
  const lines = [
    `  - id: ${id}`,
    `    kind: ${kind}`,
    `    name: ${id}`,
    ...(kind === "jack" ? [`    sourceTypeName: Circuit.${properties.Role === "input" ? "Input" : "Output"}`] : []),
    "    origin:",
    `      x: ${x}`,
    `      y: ${y}`,
    "    rotation: 0",
    "    flipped: false",
    "    terminals:",
    ...pins.flatMap(([name, role, net, dx, dy]) => [
      `      - name: ${name}`,
      `        role: ${role}`,
      `        node: ${nets.indexOf(net)}`,
      "        position:",
      `          x: ${x + dx}`,
      `          y: ${y + dy}`,
    ]),
  ];
  const entries = Object.entries(properties);
  if (entries.length === 0) lines.push("    properties: {}");
  else lines.push("    properties:", ...entries.map(([k, v]) => `      ${k}: "${v}"`));
  return lines.join("\n");
}

export const GUIDE = `# Writing a Vessel DSP circuit (.vdsp)

A .vdsp file is YAML: a list of parts, and the net (node) each pin is on. Two pins with the same \`node\` number are connected.
Node 0 is ground. Copy the example below and change it.

Rules:
- One input jack and one output jack, named under \`audio\`. The jacks are \`sourceTypeName: Circuit.Input\` and \`Circuit.Output\`. Write \`bypass: none\` under \`audio\` when the circuit has no bypass switch.
- Write one key per line, as in the example. Inline maps such as { x: 0, y: 0 } are refused.
- Every pin needs its \`role\`:
  - resistor, capacitor, inductor: end, end
    An electrolytic capacitor (1 uF or more) has a plus side: name its pins \`anode\` (plus, the side with the higher DC voltage) and
    \`cathode\` (minus), with the role \`end\` for both. Fitted the wrong way round it can fail. Smaller ones are \`a\` and \`b\`.
  - diode: anode, cathode
  - bjt: collector, base, emitter (and Polarity npn or pnp)
  - jfet, mosfet: drain, gate, source
  - opamp: nonInverting, inverting, output, supplyPositive, supplyNegative
  - potentiometer: end, wiper, end
  - rail: positive. ground: ground. jack: tip, sleeve
- Values are text: Resistance "470k", Capacitance "100n", Voltage "9 V".
- Diodes, transistors and op-amps need a real PartNumber, such as 1N4148, 2N3904 or TL072. Give an op-amp one part per amplifier.
- A dual op-amp such as TL072 is two \`opamp\` parts, each with its own supply pins.
- Do not write wires. Saving draws them from the net numbers and adds the ground symbols.
- Do not work out a layout. Saving places the parts of a circuit without wires: the signal from left to right, each part beside what it is joined to. Every part still needs an \`origin\` and every pin a \`position\`: any numbers do, such as one part every 100.
- When you change a circuit that has wires, keep its parts and wires as they are, and give a new part an \`origin\` beside what it is joined to, 100 or more from the others. Its wires are added.
- Every potentiometer and switch you add, also to a circuit you change, needs a panel control: one entry under \`deviceInterface.controls\` (\`id\`: the part's id, \`label\`: what the player shows, \`kind\`: knob or switch, \`role: control\`, \`groupId: controls\`) and its \`controlId\` in the \`members\` of the group \`controls\` under \`controlGroups\`, in the order they stand on the panel. The player hides a switch without one, and a circuit with such a switch is not saved.
- A switch is \`kind: switch\`, \`sourceTypeName: Circuit.Switch\`, with the pins common (role common) and one per position (role throw). Name its positions in the same order as those pins, in its properties: \`ControlId\`: the part's id, \`Options: "Crush,Clean"\`.
- For anything not covered here, such as LEDs or DSP chips, read get_format_docs.
- Call check_circuit before create_project, and fix what it reports.
- To change a circuit you saved before, do not make a second project: read it with get_my_project, change that text, and save with update_project.

What the check means: the circuit is simulated, not built. Tell the user that it can still fail on the bench because of a wrong
pinout, a bad joint or a part that differs from its model, and never promise that it will work when built.

Example:

\`\`\`yaml
${EXAMPLE}\`\`\`
`;
