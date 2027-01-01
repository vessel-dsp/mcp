import { type CircuitDocument, parseInterchangeYamlWithTopology, serializeInterchangeYaml } from "@vessel-dsp/core";
import { agreeDrawing, sameNets } from "./drawing/agree-drawing.js";
import { drawUnwired, withLoosePins } from "./drawing/draw-unwired.js";

export type Drawn = {
  vdsp: string;
  /** `drawn`: laid out and wired here. `as-sent`: its wires say what its nets say already. `failed`: saved as it was sent. */
  drawing: "drawn" | "as-sent" | "failed";
};

/** How many nets join two pins or more, and which, whatever numbers they go by. Ground symbols and net labels come and go in a drawing. */
export function netsOf(text: string): string {
  const { document, connectivity } = parseInterchangeYamlWithTopology(text);
  const symbols = new Set(
    document.components.filter((c) => c.kind === "ground" || c.kind === "named-wire").map((c) => c.id),
  );
  return [...connectivity.nodeMembers.values()]
    .map((pins) =>
      pins
        .filter((p) => !symbols.has(p.componentId))
        .map((p) => `${p.componentId}:${p.terminalName}`)
        .sort()
        .join(" "),
    )
    .filter((net) => net.includes(" "))
    .sort()
    .join("\n");
}

/** How long wires are looked for, in ms. What is not wired by then gets net labels. */
const TIME = 15_000;
/** Six layouts are tried in full and the three best are wired: an agent waits longer than a person at a screen. */
const LAYOUT = { time: TIME, tries: 6, wired: 3, effort: 1 };

/**
 * The circuit as the website's editor would draw it, before it is saved. An agent knows which pins are joined and has no way to
 * see the sheet, so it need not draw the wires: a file without any is laid out and wired, and one it changed after the user drew
 * it keeps the user's wires and gets the missing ones. The circuit itself is never changed.
 */
export function drawCircuit(source: string): Drawn {
  const asSent: Drawn = { vdsp: source, drawing: "failed" };
  try {
    const { document, connectivity, connectivitySource } = parseInterchangeYamlWithTopology(source);
    if (connectivitySource !== "declared") return { vdsp: source, drawing: "as-sent" };
    const nets = withLoosePins(document, connectivity.pinToNode);
    if (sameNets(document, nets)) return { vdsp: source, drawing: "as-sent" };
    const loose: CircuitDocument = { ...document, wires: [] };
    const bare = (): CircuitDocument => drawUnwired(loose, nets, LAYOUT);
    const unwired = { until: performance.now() + TIME };
    const drawn = document.wires.length > 0 ? (agreeDrawing(document, nets, { unwired }) ?? bare()) : bare();
    if (drawn === loose) return asSent;
    const vdsp = serializeInterchangeYaml(drawn);
    return netsOf(vdsp) === netsOf(source) ? { vdsp, drawing: "drawn" } : asSent;
  } catch {
    return asSent;
  }
}

export function describeDrawing({ drawing }: Drawn): string[] {
  if (drawing === "drawn") return ["The schematic was laid out and its wires drawn."];
  if (drawing === "failed")
    return [
      "The wires could not be drawn, so the schematic shows loose parts. The connections are saved. Open the project on the website to arrange them.",
    ];
  return [];
}
