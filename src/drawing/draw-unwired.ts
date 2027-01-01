// Copied from the website's schematic editor by scripts/sync-drawing.ts. Do not edit here.
import {
  type CircuitDocument,
  type Component,
  type Connectivity,
  type Point,
  pinKey,
  resolveConnectivity,
  type Wire,
} from "@vessel-dsp/core";
import { agreeDrawing, sameNets } from "./agree-drawing.js";
import { type Placeable, placeParts, type Way } from "./place-parts.js";

/**
 * A circuit that is a list of parts and nets, drawn.
 *
 * A file written by an agent or by hand often has every pin's `node:` and not one wire. It plays, for the engine reads the nets, but
 * the sheet showed loose parts, and the first edit of any kind wrote the nets anew from a drawing that joined nothing: one part
 * moved, or Format, and the pedal had no connection left (2027-01-01, `pt2399-crush-delay`: 40 nets, then none). So it is drawn when
 * it is read:
 *  - the parts are laid out by stage, the signal from left to right (`placeParts`), for the places an agent gives say little;
 *  - a part's pins stand where the editor puts them for its kind, for a symbol is drawn
 *    only from those; a part whose pins stand that way already is left as it is, turned as it is;
 *  - a chip with its pins crowded together gets room for their names: ground below, supply above, the others at their own side;
 *  - the sheet is stretched until no part stands on another, and one that still does goes to the nearest free place;
 *  - every pin on the ground gets a ground symbol of its own, and the other nets are wired by `agreeDrawing`;
 *  - a net that no wire can reach, or that is not wired within `time` ms, gets net labels of one name instead.
 *
 * It looks at `tries` layouts, each for `effort` (1 in full), and wires the `wired` best. The browser takes the quick way.
 *
 * The very same document comes back when it has a wire, when its pins are joined already.
 */
export function drawUnwired(
  given: CircuitDocument,
  named: Connectivity["pinToNode"],
  {
    time = 3000,
    tries = 1,
    wired = 1,
    effort = 0.5,
  }: { time?: number; tries?: number; wired?: number; effort?: number } = {},
): CircuitDocument {
  const begun = performance.now();
  const until = begun + time;
  const declared = withLoosePins(given, named);
  if (given.wires.length > 0 || sameNets(given, declared)) return given;
  const nets = netsOf(given, declared);
  const stood = given.components.map((c) => standing(c, nets));
  const free = stood.filter((c) => c.kind !== "ground" && c.terminals.length > 0).map(placeable);
  let best: CircuitDocument | null = null;
  const consider = (components: readonly Component[]) => {
    const [grounded, known] = withGrounds({ ...given, components }, nets);
    const drawn = agreeDrawing(grounded, known, { unwired: { until } });
    if (drawn && (!best || untidiness(drawn) < untidiness(best))) best = drawn;
  };
  const late = () => performance.now() > until;
  // the same seeds each time, so a circuit is drawn the same way every time it is opened
  const layouts: ReturnType<typeof placeParts>[] = [];
  for (let seed = 1; seed <= tries && (seed === 1 || performance.now() < begun + time / 2); seed++)
    layouts.push(placeParts(free, nets, seed, effort));
  for (const { parts } of layouts.sort((a, b) => a.cost - b.cost).slice(0, wired)) {
    if (best && late()) break;
    const placed = new Map(parts.map((c) => [c.id, c]));
    consider(apart(stood.map((c) => placed.get(c.id) ?? c)));
  }
  // where a net had no way through, the places the file gives its parts, with more room between them if need be
  const spread = stretched(stood);
  for (const room of [1, 1.3]) {
    if (late() || (best && labelsIn(best) <= labelsIn(given))) break;
    consider(spread.map((c) => at(c, room, room)));
  }
  return best ?? given;
}

const labelsIn = (d: CircuitDocument): number =>
  d.components.filter((c) => c.kind === "named-wire").length;

/** How hard a drawing is to read: how long its wires are, how often they turn and cross, and above all where there is none. */
function untidiness(d: CircuitDocument): number {
  let length = 0;
  let crossings = 0;
  const flat: Wire[] = [];
  const upright: Wire[] = [];
  for (const w of d.wires) {
    const [a, b] = w.endpoints;
    length += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    (a.y === b.y ? flat : upright).push(w);
  }
  const inside = (v: number, a: number, b: number) => v > Math.min(a, b) && v < Math.max(a, b);
  for (const {
    endpoints: [a, b],
  } of flat)
    for (const {
      endpoints: [p, q],
    } of upright)
      if (inside(p.x, a.x, b.x) && inside(a.y, p.y, q.y)) crossings++;
  const xs = d.components.map((c) => c.origin.x);
  const ys = d.components.map((c) => c.origin.y);
  const size = (v: readonly number[]) => Math.max(...v) - Math.min(...v);
  const tall = Math.max(0, size(ys) - size(xs) * 0.6);
  return length + tall * 6 + crossings * 60 + d.wires.length * 25 + labelsIn(d) * 2000;
}

/** The nets, with one of its own for each pin the file names in none: a pin that is joined to nothing. */
export function withLoosePins(
  document: CircuitDocument,
  named: Connectivity["pinToNode"],
): Connectivity["pinToNode"] {
  const all = new Map(named);
  let next = Math.max(-1, ...named.values());
  for (const c of document.components)
    for (const t of c.terminals) {
      const pin = pinKey({ componentId: c.id, terminalName: t.name });
      if (!all.has(pin)) all.set(pin, ++next);
    }
  return all;
}

type Nets = {
  of: (component: Component, terminal: string) => number | undefined;
  declared: Connectivity["pinToNode"];
  ground: ReadonlySet<number>;
  supply: ReadonlySet<number>;
};

function netsOf(document: CircuitDocument, declared: Connectivity["pinToNode"]): Nets {
  const of = (c: Component, name: string) =>
    declared.get(pinKey({ componentId: c.id, terminalName: name }));
  const on = (kind: Component["kind"]) =>
    new Set(
      document.components
        .filter((c) => c.kind === kind)
        .flatMap((c) => c.terminals.map((t) => of(c, t.name)))
        .filter((net): net is number => net !== undefined),
    );
  return { of, declared, ground: on("ground"), supply: on("rail") };
}

const snap = (v: number): number => Math.round(v / 10) * 10;
const at = (c: Component, sx: number, sy: number): Component =>
  moved(c, { x: snap(c.origin.x * sx), y: snap(c.origin.y * sy) });

function moved(c: Component, origin: Point): Component {
  const dx = origin.x - c.origin.x;
  const dy = origin.y - c.origin.y;
  if (dx === 0 && dy === 0) return c;
  return {
    ...c,
    origin,
    terminals: c.terminals.map((t) => ({
      ...t,
      position: { x: t.position.x + dx, y: t.position.y + dy },
    })),
  };
}

type Spot = readonly [x: number, y: number];
/** A way a part can stand: its turn, and where each of its pins is from its middle. */
type Pose = { rotation: Component["rotation"]; flipped: boolean; pins: readonly Spot[] };

const turned = ([x, y]: Spot, quarter: number): Spot =>
  quarter === 0 ? [x, y] : turned([-y, x], quarter - 1);
/** The four turns of a part, and the same seen in a mirror when it has one. */
function poses(pins: readonly Spot[], mirrored: boolean): Pose[] {
  const sides = mirrored ? [false, true] : [false];
  return sides.flatMap((flipped) =>
    ([0, 1, 2, 3] as const).map((rotation) => ({
      rotation,
      flipped,
      pins: pins.map(([x, y]) => turned([flipped ? -x : x, y], rotation)),
    })),
  );
}

const TWO_PINS: ReadonlySet<Component["kind"]> = new Set([
  "resistor",
  "capacitor",
  "inductor",
  "diode",
  "led",
  "thermistor",
  "fuse",
  "battery",
  "jack",
]);

/** Where the editor puts each pin of a part of this kind, in the order the file has them, or null when it is drawn as a box. */
function pinsOf(c: Component): readonly Spot[] | null {
  const byRole = (spots: Readonly<Record<string, Spot>>): readonly Spot[] | null => {
    const found = c.terminals.map((t) => spots[t.role ?? t.name]);
    const all = found.every((s): s is Spot => s !== undefined);
    return all && new Set(found).size === found.length ? (found as Spot[]) : null;
  };
  if (TWO_PINS.has(c.kind) && c.terminals.length === 2)
    return [
      [0, -20],
      [0, 20],
    ];
  if (c.kind === "bjt") return byRole({ collector: [10, -20], base: [-20, 0], emitter: [10, 20] });
  if (c.kind === "jfet" || c.kind === "mosfet")
    return byRole({ drain: [0, -20], gate: [-20, 0], source: [0, 20], bulk: [10, 0] });
  if (c.kind === "opamp")
    return byRole({
      nonInverting: [-30, -10],
      inverting: [-30, 10],
      output: [30, 0],
      supplyPositive: [0, -20],
      supplyNegative: [0, 20],
    });
  if (c.kind === "potentiometer" && c.terminals.length === 3) {
    const wiper = c.terminals.findIndex((t) => t.role === "wiper" || t.name === "wiper");
    if (wiper < 0) return null;
    const ends: Spot[] = [
      [-10, -40],
      [-10, 40],
    ];
    return c.terminals.map((_, i) => (i === wiper ? [10, 0] : (ends.shift() as Spot)));
  }
  return null;
}

/** The ways each part can stand when the whole sheet is laid out anew. */
function placeable(c: Component): Placeable {
  const pins = pinsOf(c);
  const spot = ([x, y]: Spot): Point => ({ x, y });
  const asItIs: Way = {
    rotation: c.rotation,
    flipped: c.flipped,
    pins: c.terminals.map((t) => ({ x: t.position.x - c.origin.x, y: t.position.y - c.origin.y })),
  };
  if (!pins || c.kind === "jack") return { part: c, ways: [asItIs] };
  const upright = poses(pins, pins.length > 2).filter(
    (p) =>
      pins.length === 2 || (p.flipped ? p.rotation === 2 || p.rotation === 0 : p.rotation === 0),
  );
  // a transistor or an op-amp is drawn from left to right; upside down it is mirrored too
  const ways = upright.filter((p) => !isDevice(c) || !p.flipped || p.rotation === 2);
  return { part: c, ways: ways.map((p) => ({ ...p, pins: p.pins.map(spot) })) };
}
const isDevice = (c: Component): boolean => ["opamp", "bjt", "jfet", "mosfet"].includes(c.kind);

/** The part with its pins where its symbol has them, standing the way its nets ask for when the file does not say. */
function standing(c: Component, nets: Nets): Component {
  const origin = { x: snap(c.origin.x), y: snap(c.origin.y) };
  const pose = (p: Pose): Component => ({
    ...c,
    origin,
    rotation: p.rotation,
    flipped: p.flipped,
    terminals: c.terminals.map((t, i) => {
      const [x, y] = p.pins[i] as Spot;
      return { ...t, position: { x: origin.x + x, y: origin.y + y } };
    }),
  });
  if (c.kind === "ground" || c.kind === "rail")
    return { ...c, origin, terminals: c.terminals.map((t) => ({ ...t, position: origin })) };
  const pins = pinsOf(c);
  if (!pins) return roomy(moved(c, origin), nets);

  const given = c.terminals.map(
    (t): Spot => [t.position.x - c.origin.x, t.position.y - c.origin.y],
  );
  const choices = poses(pins, pins.length > 2);
  const drawnSo = choices.find((p) =>
    p.pins.every(([x, y], i) => x === given[i]?.[0] && y === given[i]?.[1]),
  );
  if (drawnSo) return pose(drawnSo);
  if (pins.length > 2) return pose(choices[0] as Pose);

  const [first, second] = c.terminals.map((t) => nets.of(c, t.name) ?? -1) as [number, number];
  const upright = choices[0] as Pose;
  const upsideDown = choices[2] as Pose;
  if (nets.ground.has(second) || nets.supply.has(first) || c.kind === "jack") return pose(upright);
  if (nets.ground.has(first) || nets.supply.has(second)) return pose(upsideDown);
  const [[ax, ay], [bx, by]] = given as [Spot, Spot];
  if (Math.abs(ay - by) > Math.abs(ax - bx)) return pose(ay > by ? upsideDown : upright);
  // a quarter turn stands the first pin at the right
  return pose(choices[ax > bx ? 1 : 3] as Pose);
}

/** The least room between two pins at one side of a chip, and the least half width, for their names to be read. */
const PITCH = 20;
const HALF_CHIP = 60;

/** A part whose pins are crowded, or stand away from it, with room between them round its middle; any other as it is. */
function roomy(c: Component, nets: Nets): Component {
  if (c.terminals.length === 0) return c;
  const xs = c.terminals.map((t) => t.position.x);
  const ys = c.terminals.map((t) => t.position.y);
  const crowded = c.terminals.some((a, i) =>
    c.terminals.some(
      (b, j) =>
        j > i &&
        Math.abs(a.position.x - b.position.x) < PITCH &&
        Math.abs(a.position.y - b.position.y) < PITCH,
    ),
  );
  const middle = (Math.min(...xs) + Math.max(...xs)) / 2;
  const off = (v: number, low: number, high: number) => v < low || v > high;
  const aside =
    off(c.origin.x, Math.min(...xs), Math.max(...xs)) ||
    off(c.origin.y, Math.min(...ys), Math.max(...ys));
  const few = c.terminals.length < 3;
  if (!crowded && !aside && (few || Math.max(...xs) - Math.min(...xs) >= HALF_CHIP)) return c;
  if (few) {
    const reach = c.terminals.length === 1 ? 0 : PITCH;
    return {
      ...c,
      rotation: 0,
      flipped: false,
      terminals: c.terminals.map((t, i) => ({
        ...t,
        position: { x: c.origin.x + (i === 0 ? -reach : reach), y: c.origin.y },
      })),
    };
  }

  const sides = { top: [], bottom: [], left: [], right: [] } as Record<string, string[]>;
  const sorted = [...c.terminals].sort(
    (a, b) => a.position.y - b.position.y || a.position.x - b.position.x,
  );
  for (const t of sorted) {
    const net = nets.of(c, t.name) ?? -1;
    const side = nets.ground.has(net)
      ? "bottom"
      : nets.supply.has(net)
        ? "top"
        : t.position.x <= middle
          ? "left"
          : "right";
    sides[side]?.push(t.name);
  }
  const { top = [], bottom = [], left = [], right = [] } = sides;
  const half = snap(Math.max(HALF_CHIP, Math.max(top.length, bottom.length) * PITCH));
  const tall = Math.max(30, Math.max(left.length, right.length) * PITCH);
  const spots = new Map<string, Spot>();
  const spread = (names: string[], spot: (along: number) => Spot) => {
    for (const [i, name] of names.entries())
      spots.set(name, spot((2 * i - (names.length - 1)) * PITCH));
  };
  spread(left, (y) => [-half, y]);
  spread(right, (y) => [half, y]);
  spread(top, (x) => [x, -tall]);
  spread(bottom, (x) => [x, tall]);
  return {
    ...c,
    rotation: 0,
    flipped: false,
    terminals: c.terminals.map((t) => {
      const [x, y] = spots.get(t.name) as Spot;
      return { ...t, position: { x: c.origin.x + x, y: c.origin.y + y } };
    }),
  };
}

/** What a part takes with its names beside it, and room for a wire to pass. */
function roomOf(c: Component) {
  const xs = c.terminals.map((t) => t.position.x);
  const ys = c.terminals.map((t) => t.position.y);
  const pad = c.kind === "ground" || c.kind === "rail" ? 5 : 20;
  return {
    x0: Math.min(...xs) - pad,
    x1: Math.max(...xs) + pad,
    y0: Math.min(...ys) - pad,
    y1: Math.max(...ys) + pad,
  };
}

/** The parts further apart, the same amount everywhere, until none stands on another. The order they were put in stays. */
function stretched(parts: readonly Component[]): readonly Component[] {
  const overlaps = (list: readonly Component[]): number => {
    const boxes = list.filter((c) => c.terminals.length > 0).map(roomOf);
    let count = 0;
    for (const [i, a] of boxes.entries())
      for (const b of boxes.slice(i + 1))
        if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) count++;
    return count;
  };
  let best = { parts, left: overlaps(parts), size: 1 };
  if (best.left === 0) return parts;
  const steps = [1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  for (const sx of steps) {
    for (const sy of steps) {
      const next = parts.map((c) => at(c, sx, sy));
      const left = overlaps(next);
      const size = sx * sy;
      if (left < best.left || (left === best.left && size < best.size))
        best = { parts: next, left, size };
    }
  }
  return best.left === 0 ? best.parts : apart(best.parts);
}

/** The parts that still stand on another, each in the nearest free place: a file may give many of them one place, or none at all. */
function apart(parts: readonly Component[]): readonly Component[] {
  const placed: { part: Component; box: ReturnType<typeof roomOf> }[] = [];
  // the biggest keep their places
  for (const c of [...parts].sort((a, b) => b.terminals.length - a.terminals.length)) {
    if (c.terminals.length === 0) {
      placed.push({ part: c, box: { x0: 0, x1: 0, y0: 0, y1: 0 } });
      continue;
    }
    const box = roomOf(c);
    const free = (x: number, y: number): boolean =>
      placed.every(
        ({ part, box: b }) =>
          part.terminals.length === 0 ||
          box.x0 + x >= b.x1 ||
          b.x0 >= box.x1 + x ||
          box.y0 + y >= b.y1 ||
          b.y0 >= box.y1 + y,
      );
    const [x, y] = nearest(free);
    placed.push({
      part: moved(c, { x: c.origin.x + x, y: c.origin.y + y }),
      box: { x0: box.x0 + x, x1: box.x1 + x, y0: box.y0 + y, y1: box.y1 + y },
    });
  }
  const at = new Map(placed.map(({ part }) => [part.id, part]));
  return parts.map((c) => at.get(c.id) as Component);
}

/** The nearest step that is free, looked for in squares that grow. There is always one outside all the parts. */
function nearest(free: (x: number, y: number) => boolean): Spot {
  const step = 20;
  for (let ring = 0; ; ring++) {
    for (let i = -ring; i <= ring; i++) {
      for (const [x, y] of [
        [ring, i],
        [-ring, i],
        [i, ring],
        [i, -ring],
      ] as const)
        if (free(x * step, y * step)) return [x * step, y * step];
    }
  }
}

/** A ground symbol under every pin on the ground, for the one the file has, and the nets with their pins in them. */
function withGrounds(
  document: CircuitDocument,
  nets: Nets,
): [CircuitDocument, Connectivity["pinToNode"]] {
  const own = document.components.find((c) => c.kind === "ground");
  // one net of ground, or there is no saying which symbol is whose
  if (!own || nets.ground.size !== 1) return [document, nets.declared];
  const name = own.terminals[0]?.name as string;
  const parts = document.components.filter((c) => c.kind !== "ground");
  const declared = new Map(nets.declared);
  for (const c of document.components)
    if (c.kind === "ground" && c !== own)
      for (const t of c.terminals)
        declared.delete(pinKey({ componentId: c.id, terminalName: t.name }));

  const ids = new Set(parts.map((c) => c.id));
  let count = 1;
  const nextId = (): string => {
    let id = own.id;
    while (ids.has(id)) id = `${own.id}${++count}`;
    ids.add(id);
    return id;
  };
  const boxes = parts.map(roomOf);
  const pins = new Set(
    parts.flatMap((c) => c.terminals.map((t) => `${t.position.x},${t.position.y}`)),
  );
  const grounds: Component[] = [];
  const wires: Wire[] = [];
  for (const [i, c] of parts.entries()) {
    for (const t of c.terminals) {
      if (!nets.ground.has(nets.of(c, t.name) ?? -1)) continue;
      const pin = t.position;
      const dx = pin.x - c.origin.x;
      const dy = pin.y - c.origin.y;
      // straight down where the pin points down, and beside the part first where it does not
      const down = dy > 0 && dy >= Math.abs(dx) ? 0 : Math.abs(dy) > Math.abs(dx) ? 30 : 20;
      const x = pin.x + (dx < 0 ? -down : down);
      const mark: Point = { x, y: pin.y + 20 };
      const box = { x0: mark.x - 9, x1: mark.x + 9, y0: mark.y, y1: mark.y + 15 };
      const free =
        !pins.has(`${mark.x},${mark.y}`) &&
        (down === 0 || !pins.has(`${x},${pin.y}`)) &&
        boxes.every(
          (b, j) => j === i || box.x1 <= b.x0 || b.x1 <= box.x0 || box.y1 <= b.y0 || b.y1 <= box.y0,
        );
      if (!free) continue;
      const id = nextId();
      grounds.push({
        ...own,
        id,
        name: own.name === own.id ? id : own.name,
        origin: mark,
        terminals: [{ ...(own.terminals[0] as Component["terminals"][number]), position: mark }],
      });
      declared.set(pinKey({ componentId: id, terminalName: name }), [...nets.ground][0] as number);
      const corner = { x, y: pin.y };
      if (down !== 0)
        wires.push({ id: `wire-net-ground-${grounds.length}a`, endpoints: [pin, corner] });
      wires.push({ id: `wire-net-ground-${grounds.length}`, endpoints: [corner, mark] });
    }
  }
  if (grounds.length === 0) return [document, nets.declared];
  const next = { ...document, components: [...parts, ...grounds], wires };
  // a pin the symbols left out is wired by the router; a symbol that joined something else is not worth having
  const drawn = resolveConnectivity(next).pinToNode;
  for (const pin of drawn.keys()) if (!declared.has(pin)) return [document, nets.declared];
  return [next, declared];
}
