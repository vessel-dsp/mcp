// Copied from the website's schematic editor by scripts/sync-drawing.ts. Do not edit here.
import type { CircuitDocument, Point, Wire } from "@vessel-dsp/core";

/** Two points are the same place when they are this close (the document's own numbers are not always whole). */
const SAME = 1e-6;

const near = (a: Point, b: Point): boolean =>
  Math.abs(a.x - b.x) <= SAME && Math.abs(a.y - b.y) <= SAME;

/** True when `p` lies on the segment `a`-`b`, ends included (a zero-length segment is the point `a`). */
export function onSegment(p: Point, a: Point, b: Point): boolean {
  if (near(a, b)) return near(p, a);
  const cross = (p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x);
  if (Math.abs(cross) > SAME * Math.hypot(b.x - a.x, b.y - a.y)) return false;
  return (
    p.x >= Math.min(a.x, b.x) - SAME &&
    p.x <= Math.max(a.x, b.x) + SAME &&
    p.y >= Math.min(a.y, b.y) - SAME &&
    p.y <= Math.max(a.y, b.y) + SAME
  );
}

/** Two wires are joined when an end of one is on the other (an end to end join or a T). A crossing alone is a hop. */
function joined(a: Wire, b: Wire): boolean {
  const [a0, a1] = a.endpoints;
  const [b0, b1] = b.endpoints;
  return (
    onSegment(a0, b0, b1) || onSegment(a1, b0, b1) || onSegment(b0, a0, a1) || onSegment(b1, a0, a1)
  );
}

/**
 * The document without the wires that touch no part. A wire belongs to a group of wires joined end to end or by a T,
 * and a group that reaches no part's pin is floating: it carries no signal and joins nothing, so it is only noise on
 * the sheet (the two red dots of a wire one unit long, left by a click or by a part taken away).
 *
 * A wire with one loose end stays: its other end is wired up, and the free end is where the next wire starts. A pin
 * anywhere on a wire, not only at its ends, counts as touching, so no wire that may be wired to a part is taken away.
 * The same document comes back when nothing floats.
 */
export function dropFloatingWires(document: CircuitDocument): CircuitDocument {
  const wires = document.wires;
  if (wires.length === 0) return document;
  const pins = document.components.flatMap((component) =>
    component.terminals.map((terminal) => terminal.position),
  );

  const group = wireGroups(wires);
  const wiredUp = new Set<number>();
  wires.forEach((wire, n) => {
    const [a, b] = wire.endpoints;
    if (pins.some((pin) => onSegment(pin, a, b))) wiredUp.add(group[n] as number);
  });

  const kept = wires.filter((_, n) => wiredUp.has(group[n] as number));
  return kept.length === wires.length ? document : { ...document, wires: kept };
}

/**
 * Which group each wire belongs to: the wires joined end to end or by a T share a number (a crossing alone is a hop and does
 * not join). The number is the place in the list of a wire of the group, so it says nothing but "the same group".
 */
export function wireGroups(wires: readonly Wire[]): number[] {
  const root = wires.map((_, n) => n);
  const find = (n: number): number => {
    let at = n;
    while (root[at] !== at) {
      root[at] = root[root[at] as number] as number;
      at = root[at] as number;
    }
    return at;
  };
  for (let i = 0; i < wires.length; i++) {
    for (let j = i + 1; j < wires.length; j++) {
      if (joined(wires[i] as Wire, wires[j] as Wire)) root[find(i)] = find(j);
    }
  }
  return wires.map((_, n) => find(n));
}
