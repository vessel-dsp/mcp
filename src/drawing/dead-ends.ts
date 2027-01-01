// Copied from the website's schematic editor by scripts/sync-drawing.ts. Do not edit here.
import { type CircuitDocument, orthogonalPath, type Point, type Wire } from "@vessel-dsp/core";
import { onSegment } from "./floating-wires.js";

/**
 * What deleting a part leaves behind: its leads. Core's `delete-component` takes the part and keeps every wire, so a wire that
 * ran from the part's pin to a T on another wire is left with a free end, a dead end drawn as a stub (and a bent wire keeps the
 * stub in the middle of its drawing). `trimLeftoverWires` takes those back to the place where something else is wired.
 *
 * It trims only an end that the edit itself freed: something was on that spot before (a pin, or another wire's end or body) and
 * nothing is there now. A dead end that was already free before the edit is somebody's start of the next wire (the stub Add
 * T-junction makes, a wire left to be drawn from) and stays.
 */

type Leg = readonly [Point, Point];

const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/** The straight pieces a wire is drawn in, as the canvas draws it: one, or two when its ends are not in line (`orthogonalPath`). */
function legsOf(wire: Wire): Leg[] {
  const path = orthogonalPath(wire.endpoints[0], wire.endpoints[1]);
  return path.slice(1).map((to, i) => [path[i] as Point, to]);
}

const touchesLegs = (p: Point, wire: Wire): boolean =>
  legsOf(wire).some(([a, b]) => onSegment(p, a, b));

const pinsOf = (document: CircuitDocument): Point[] =>
  document.components.flatMap((c) => c.terminals.map((t) => t.position));

/** Whether anything but `wire` is on `p` in `document`: a pin, or the end or the body of another wire. */
function occupied(document: CircuitDocument, p: Point, wire: Wire): boolean {
  return (
    pinsOf(document).some((pin) => same(pin, p)) ||
    document.wires.some((other) => other.id !== wire.id && touchesLegs(p, other))
  );
}

const lengthOf = ([a, b]: Leg): number => Math.hypot(b.x - a.x, b.y - a.y);

/**
 * The path of `wire` as drawn, walked from the end `from` (0 or 1): the points it passes, so the corner is where the canvas puts
 * it for the stored order of the ends, not where walking the other way would put it.
 */
function pathFrom(wire: Wire, from: 0 | 1): Point[] {
  const path = [...orthogonalPath(wire.endpoints[0], wire.endpoints[1])];
  return from === 0 ? path : path.reverse();
}

/** How far along `path` the point `p` is, or null when it is not on it. `from` says which leg it is on. */
function distanceAlong(path: readonly Point[], p: Point): { at: number; leg: number } | null {
  let walked = 0;
  for (let leg = 0; leg < path.length - 1; leg++) {
    const a = path[leg] as Point;
    const b = path[leg + 1] as Point;
    if (onSegment(p, a, b)) return { at: walked + Math.hypot(p.x - a.x, p.y - a.y), leg };
    walked += lengthOf([a, b]);
  }
  return null;
}

const freshId = (taken: ReadonlySet<string>): string => {
  let n = taken.size + 1;
  while (taken.has(`wire-${n}`)) n += 1;
  return `wire-${n}`;
};

/** The wires with `wire` cut back from its loose end `end` to the first place along it where something else is wired. */
function cutBack(document: CircuitDocument, wire: Wire, end: 0 | 1): Wire[] | null {
  const path = pathFrom(wire, end);
  const far = path[path.length - 1] as Point;
  const candidates: Point[] = [
    ...pinsOf(document),
    ...document.wires.filter((w) => w.id !== wire.id).flatMap((w) => [...w.endpoints]),
  ];
  let best = { at: distanceAlong(path, far)?.at ?? 0, leg: path.length - 2, point: far };
  for (const point of candidates) {
    const found = distanceAlong(path, point);
    if (found && found.at > 0 && found.at < best.at) best = { ...found, point };
  }
  if (same(best.point, far)) return null;

  // What is left runs from the anchor to the far end, through the corner when the anchor is before it.
  const rest = [best.point, ...path.slice(best.leg + 1)].filter(
    (p, i, all) => i === 0 || !same(p, all[i - 1] as Point),
  );
  const taken = new Set(document.wires.map((w) => w.id));
  return rest.slice(1).map((to, i) => {
    // The piece nearest the anchor keeps the wire's id; a second piece (the part past a corner) gets a new one.
    let id = wire.id;
    if (i > 0) {
      id = freshId(taken);
      taken.add(id);
    }
    return { id, endpoints: [rest[i] as Point, to] as const };
  });
}

/** Which end of `wire` is a dead end the edit freed (0 or 1), when exactly one is. */
function freedEnd(before: CircuitDocument, after: CircuitDocument, wire: Wire): 0 | 1 | null {
  const loose = ([0, 1] as const).filter((i) => !occupied(after, wire.endpoints[i], wire));
  if (loose.length !== 1) return null;
  const end = loose[0] as 0 | 1;
  return occupied(before, wire.endpoints[end], wire) ? end : null;
}

/**
 * `after` (the document once part were deleted from `before`) with the dead ends the deletion left cut back: each wire that now
 * stops in the air where a pin was is shortened to the nearest pin or wire it passes, or removed when there is none, and the wire
 * behind it then is the dead end, and so on up to the T. The same document comes back when nothing was freed.
 */
export function trimLeftoverWires(
  before: CircuitDocument,
  after: CircuitDocument,
): CircuitDocument {
  let wires = after.wires;
  for (let guard = 0; guard < 10 * (after.wires.length + 1); guard++) {
    const now = { ...after, wires };
    let next: Wire[] | null = null;
    for (const wire of wires) {
      const end = freedEnd(before, now, wire);
      if (end === null) continue;
      const kept = cutBack(now, wire, end) ?? [];
      next = wires.flatMap((w) => (w.id === wire.id ? kept : [w]));
      break;
    }
    if (next === null) break;
    wires = next;
  }
  return wires === after.wires ? after : { ...after, wires };
}
