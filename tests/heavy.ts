import { EXAMPLE } from "../src/guide";

/** The guide's example with a long diode ladder hung on its output: slow to simulate, and slower the longer it is. */
export function heavyCircuit(stages: number): string {
  const part = (id: string, kind: string, x: number, y: number, pins: [string, string, number][], property: string) =>
    [
      `  - id: ${id}`,
      `    kind: ${kind}`,
      `    name: ${id}`,
      "    origin:",
      `      x: ${x}`,
      `      y: ${y}`,
      "    rotation: 0",
      "    flipped: false",
      "    terminals:",
      ...pins.flatMap(([name, role, node], i) => [
        `      - name: ${name}`,
        `        role: ${role}`,
        `        node: ${node}`,
        "        position:",
        `          x: ${x + (i ? 20 : -20)}`,
        `          y: ${y}`,
      ]),
      "    properties:",
      `      ${property}`,
    ].join("\n");
  const parts = Array.from({ length: stages }, (_, i) => {
    // Node 6 is the example's output; the ladder's own nodes start at 101.
    const from = i === 0 ? 6 : 100 + i;
    const x = i * 100;
    return [
      part(`RL${i}`, "resistor", x, 300, [["a", "end", from], ["b", "end", 101 + i]], 'Resistance: "1k"'),
      part(`DL${i}`, "diode", x, 500, [["a", "anode", 101 + i], ["c", "cathode", 0]], 'PartNumber: "1N4148"'),
    ].join("\n");
  });
  return `${EXAMPLE}${parts.join("\n")}\n`;
}
