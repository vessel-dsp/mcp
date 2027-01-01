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
import { trimLeftoverWires } from "./dead-ends.js";
import { withOrigin } from "./with-origin.js";

/**
 * The drawing made to agree with the nets its file declares.
 *
 * A file says what is connected twice: in `nodes:`, which the engine and the boards read, and by where its wires run. The editor
 * keeps the drawing alone, and writes `nodes:` anew from it, so where the two differ the first edit of any kind (a part moved
 * 10 px, Format) wired the pedal the way the drawing reads: a ground wire drawn straight down through three other parts' pins
 * shorted ten nets into one (2026-12-27, `simple-vibrato`). Here the wires that say something else are taken out, and what they
 * joined is joined again by a straight-cornered route that touches nothing of another net. Every other wire stays as it is, and
 * no part moves but one whose pin lies on a pin of another net, or on its leg, which no wire could part.
 *
 * The very same document is handed back when the two agree already, and null when they do not and no way was found to make them.
 * `wholeSheet: false` never wires the whole sheet again and moves no part, which an edit of one part must not do.
 * `unwired` is for a file with nets and no wires, which is otherwise left as it is: see `Unwired`.
 */
export function agreeDrawing(
  given: CircuitDocument,
  declared: Connectivity["pinToNode"],
  { wholeSheet = true, unwired }: { wholeSheet?: boolean; unwired?: Unwired } = {},
): CircuitDocument | null {
  // with no wires at all the file is a list of parts and nets, not a drawing that says something else
  if ((wholeSheet && !unwired && given.wires.length === 0) || sameNets(given, declared))
    return given;
  const document = wholeSheet ? parted(given, declared) : given;
  if (!document) return null;
  const netAt = new Map<string, number>();
  for (const c of document.components)
    for (const t of c.terminals) netAt.set(key(t.position), netOfPin(declared, c, t) as Net);
  // the wires that agree are kept; only if that leaves no way through is the whole sheet wired again
  for (const kept of wholeSheet ? [agreeing(document, netAt), []] : [agreeing(document, netAt)]) {
    const next = joinedInTurn(document, kept, declared, unwired);
    if (next && sameNets(next.document, next.declared))
      return withoutTails(given, next.document, next.declared);
  }
  return null;
}

/**
 * How a circuit without a drawing is wired: a net that no wire can reach gets a net label of one name on every piece, and so does
 * every net still in pieces at `until` (`performance.now()`), when no more wires are looked for.
 */
export type Unwired = { until: number };

/** Whether the drawing joins exactly the pins the file says are one net. */
export function sameNets(
  document: CircuitDocument,
  declared: Connectivity["pinToNode"],
  drawn: Connectivity["pinToNode"] = resolveConnectivity(document).pinToNode,
): boolean {
  const to = new Map<number, number>();
  const from = new Map<number, number>();
  for (const [pin, a] of drawn) {
    const b = declared.get(pin);
    if (b === undefined) return false;
    if ((to.get(a) ?? b) !== b || (from.get(b) ?? a) !== a) return false;
    to.set(a, b);
    from.set(b, a);
  }
  return true;
}

/** How the name of a wire made here begins. */
export const ROUTED = "wire-net-";

const GRID = 10;
/** Room round the parts for a wire to go round the outside. */
const MARGIN = 60;
const BEND = 25;
const CROSSING = 15;
/** What a step through a part's body costs, in steps: a way round is taken unless it is very long. */
const THROUGH_PART = 25;
const HALF_BODY = 14;
/** What a step through a part's name or value costs, in steps, when the whole sheet is drawn here. */
const THROUGH_TEXT = 4;

type Net = number;
const key = (p: Point): string => `${p.x},${p.y}`;
const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/** Whether `p` is on the segment `a`-`b`, at neither end. */
function onBody(p: Point, a: Point, b: Point): boolean {
  if (same(p, a) || same(p, b)) return false;
  return (
    (b.x - a.x) * (p.y - a.y) === (b.y - a.y) * (p.x - a.x) &&
    p.x >= Math.min(a.x, b.x) &&
    p.x <= Math.max(a.x, b.x) &&
    p.y >= Math.min(a.y, b.y) &&
    p.y <= Math.max(a.y, b.y)
  );
}

const netOfPin = (
  declared: Connectivity["pinToNode"],
  c: Component,
  t: Component["terminals"][number],
): Net | undefined => declared.get(pinKey({ componentId: c.id, terminalName: t.name }));

/** The parts with no pin on a pin of another net: the one with fewer pins stands in the nearest free place instead. */
function parted(
  document: CircuitDocument,
  declared: Connectivity["pinToNode"],
): CircuitDocument | null {
  const placed: Component[] = [];
  const pinsOf = (c: Component) =>
    c.terminals.map((t) => ({
      pin: t.position,
      leg: legOf(c, t),
      net: netOfPin(declared, c, t) as Net,
    }));
  // a pin on another part's pin, or on the leg of one, is joined to it as soon as a wire ends there
  const clashes = (c: Component): boolean =>
    placed.some((o) =>
      pinsOf(o).some((a) =>
        pinsOf(c).some(
          (b) =>
            a.net !== b.net &&
            (same(a.pin, b.pin) || onBody(a.pin, b.pin, b.leg) || onBody(b.pin, a.pin, a.leg)),
        ),
      ),
    );
  const moved = new Map<string, Component>();
  // the parts with most pins are placed first, so a supply mark gives way to a chip
  const byPins = [...document.components].sort((a, b) => b.terminals.length - a.terminals.length);
  for (const c of byPins) {
    if (c.terminals.some((t) => netOfPin(declared, c, t) === undefined)) return null;
    let here: Component | undefined = c;
    if (clashes(c)) {
      const free = (at: Component): boolean => {
        const box = bodyOf(at);
        return byPins.every((o) => {
          if (o === c || o.terminals.length === 0) return true;
          const b = bodyOf(moved.get(o.id) ?? o);
          return box.x1 < b.x0 || b.x1 < box.x0 || box.y1 < b.y0 || b.y1 < box.y0;
        });
      };
      here = NEARBY.map((d) => withOrigin(c, { x: c.origin.x + d.x, y: c.origin.y + d.y })).find(
        free,
      );
      if (!here) return null;
      moved.set(c.id, here);
    }
    placed.push(here);
  }
  if (moved.size === 0) return document;
  return { ...document, components: document.components.map((c) => moved.get(c.id) ?? c) };
}

/** Steps to the places round a point, the nearest first. */
const NEARBY: readonly Point[] = Array.from({ length: 41 * 41 }, (_, i) => ({
  x: ((i % 41) - 20) * 10,
  y: (Math.floor(i / 41) - 20) * 10,
})).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));

/** The drawing without the wire ends that led to a wire that was taken out and lead nowhere now. */
function withoutStubs(
  before: CircuitDocument,
  after: CircuitDocument,
  declared: Connectivity["pinToNode"],
): CircuitDocument {
  const looseIn = (d: CircuitDocument) => {
    const ends = new Map<string, number>();
    const add = (p: Point) => ends.set(key(p), (ends.get(key(p)) ?? 0) + 1);
    for (const w of d.wires) w.endpoints.forEach(add);
    for (const c of d.components) for (const t of c.terminals) add(t.position);
    return (p: Point) =>
      ends.get(key(p)) === 1 && !d.wires.some((w) => onBody(p, w.endpoints[0], w.endpoints[1]));
  };
  const wasLoose = looseIn(before);
  let current = after;
  for (;;) {
    const loose = looseIn(current);
    const next = current.wires
      .filter((w) => w.endpoints.some((p) => loose(p) && !wasLoose(p)))
      .map((stub) => ({ ...current, wires: current.wires.filter((w) => w !== stub) }))
      .find((d) => sameNets(d, declared));
    if (!next) return current;
    current = next;
  }
}

/** Where a pin's leg ends: the line from it to its part's middle. Core joins a wire that ends on the leg to the pin. */
function legOf(c: Component, t: Component["terminals"][number]): Point {
  const p = t.position;
  const upright = Math.abs(p.y - c.origin.y) >= Math.abs(p.x - c.origin.x);
  return upright ? { x: p.x, y: c.origin.y } : { x: c.origin.x, y: p.y };
}

const legsOf = (document: CircuitDocument, netAt: ReadonlyMap<string, Net>) =>
  document.components.flatMap((c) =>
    c.terminals.map((t) => ({
      pin: t.position,
      end: legOf(c, t),
      net: netAt.get(key(t.position)) as Net,
    })),
  );

/** The wires that say nothing the nets do not. */
function agreeing(document: CircuitDocument, netAt: ReadonlyMap<string, Net>): Wire[] {
  // Wires that share an end are one piece, whose net is that of the pins at its ends.
  const parent = new Map<string, string>();
  const find = (a: string): string => {
    let root = a;
    while ((parent.get(root) ?? root) !== root) root = parent.get(root) as string;
    parent.set(a, root);
    return root;
  };
  for (const w of document.wires) parent.set(find(key(w.endpoints[0])), find(key(w.endpoints[1])));
  const rootOf = (w: Wire): string => find(key(w.endpoints[0]));
  const netsOf = new Map<string, Set<Net>>();
  for (const w of document.wires) {
    const nets = netsOf.get(rootOf(w)) ?? new Set<Net>();
    for (const end of w.endpoints) {
      const net = netAt.get(key(end));
      if (net !== undefined) nets.add(net);
    }
    netsOf.set(rootOf(w), nets);
  }
  // A piece on no pin hangs on the wires its ends touch, or whose ends touch it.
  for (let grew = true; grew; ) {
    grew = false;
    for (const w of document.wires) {
      const nets = netsOf.get(rootOf(w)) as Set<Net>;
      if (nets.size > 0) continue;
      for (const o of document.wires) {
        const [net, ...more] = netsOf.get(rootOf(o)) as Set<Net>;
        if (net === undefined || more.length > 0) continue;
        const [a, b] = w.endpoints;
        const [c, d] = o.endpoints;
        if (![a, b].some((p) => onBody(p, c, d)) && ![c, d].some((p) => onBody(p, a, b))) continue;
        nets.add(net);
        grew = true;
        break;
      }
    }
  }
  const netOf = (w: Wire): Net => [...(netsOf.get(rootOf(w)) as Set<Net>)][0] as Net;
  // A piece that ends on two nets' pins, or on nothing, tells nothing worth keeping.
  let wires = document.wires.filter((w) => netsOf.get(rootOf(w))?.size === 1);
  // A wire that runs over another net's pin goes first, then one that runs over another net's wire end, or ends on its pin's leg.
  const pins = document.components.flatMap((c) => c.terminals.map((t) => t.position));
  wires = wires.filter(
    (w) =>
      !pins.some(
        (p) => netAt.get(key(p)) !== netOf(w) && onBody(p, w.endpoints[0], w.endpoints[1]),
      ),
  );
  const legs = legsOf(document, netAt);
  wires = wires.filter(
    (w) =>
      !legs.some((l) => l.net !== netOf(w) && w.endpoints.some((p) => onBody(p, l.pin, l.end))),
  );
  for (;;) {
    const over = wires.find((w) =>
      wires.some(
        (o) =>
          netOf(o) !== netOf(w) &&
          o.endpoints.some((p) => onBody(p, w.endpoints[0], w.endpoints[1])),
      ),
    );
    if (!over) return wires;
    wires = wires.filter((w) => w !== over);
  }
}

/** `after` without its stubs, and with each wire whose end was freed cut back to the last place where it joins something. */
function withoutTails(
  before: CircuitDocument,
  after: CircuitDocument,
  declared: Connectivity["pinToNode"],
): CircuitDocument {
  const bare = withoutStubs(before, after, declared);
  const trimmed = trimLeftoverWires(before, bare);
  return sameNets(trimmed, declared) ? trimmed : bare;
}

/** A wired drawing, and the nets with the pins of its labels in them. */
type Wired = { document: CircuitDocument; declared: Connectivity["pinToNode"] };

/** How many times the nets are put in another order before the wiring is given up. */
const ORDERS = 8;

/**
 * `joined`, and when a net has no way through, again with that net wired before the others: a pin in the middle of a switch may
 * have one way out, which another net's wire took.
 */
function joinedInTurn(
  document: CircuitDocument,
  kept: readonly Wire[],
  declared: Connectivity["pinToNode"],
  unwired: Unwired | undefined,
): Wired | null {
  let first: readonly Net[] = [];
  /** The drawing with the fewest labels so far. */
  let best: (Wired & { labels: number }) | null = null;
  for (let n = 0; n < ORDERS; n++) {
    // the labels put in have pins of their own
    const known = new Map(declared);
    const result = joined(document, kept, known, first, unwired);
    if (result.document && (!best || result.labels < best.labels))
      best = { document: result.document, declared: known, labels: result.labels };
    // wired first already, so its order is not what is in the way
    if (result.stuck === undefined || result.stuck === first[0]) break;
    if (unwired && performance.now() > unwired.until) break;
    first = [result.stuck, ...first.filter((net) => net !== result.stuck)];
  }
  return best;
}

/** `kept` with every net's loose pieces joined by new wires, the nets of `first` before the others; or labelled; and the first net that cannot be wired. */
function joined(
  document: CircuitDocument,
  kept: readonly Wire[],
  declared: Map<string, Net>,
  first: readonly Net[],
  unwired: Unwired | undefined,
): { document?: CircuitDocument; labels: number; stuck?: Net } {
  const taken = new Set(document.wires.map((w) => w.id));
  let count = 0;
  const nextId = (): string => {
    let id = `${ROUTED}${++count}`;
    while (taken.has(id)) id = `${ROUTED}${++count}`;
    return id;
  };
  let current: CircuitDocument = { ...document, wires: [...kept] };
  let labels = 0;
  /** The first net no wire could reach. */
  let stuck: Net | undefined;
  // Reading the whole sheet again for each wire took most of the time. A wire joins the two pieces it was drawn between and, for it
  // touches nothing of another net, no more; the sheet is read again only when nothing is loose by that count.
  let drawn = new Map(resolveConnectivity(current).pinToNode);
  let counted = false;
  // each turn joins two pieces of a net, so there are never more turns than pins
  for (let turn = 0; turn <= declared.size; turn++) {
    const nodesOf = new Map<Net, Set<number>>();
    for (const [pin, node] of drawn) {
      const net = declared.get(pin) as Net;
      nodesOf.set(net, (nodesOf.get(net) ?? new Set()).add(node));
    }
    const isLoose = (net: Net): boolean => (nodesOf.get(net)?.size ?? 0) > 1;
    const loose = first.find(isLoose) ?? [...nodesOf.keys()].find(isLoose);
    if (loose === undefined) {
      if (!counted) return { document: current, labels, stuck };
      drawn = new Map(resolveConnectivity(current).pinToNode);
      counted = false;
      continue;
    }
    const late = unwired !== undefined && performance.now() > unwired.until;
    const way = late ? null : route(current, drawn, declared, loose, unwired !== undefined);
    if (!way) {
      if (!unwired) return { labels, stuck: loose };
      if (!late) stuck ??= loose;
      const before = current.components.length;
      current = labelled(
        current,
        drawn,
        declared,
        late ? [...nodesOf.keys()].filter(isLoose) : [loose],
      );
      labels += current.components.length - before;
      drawn = new Map(resolveConnectivity(current).pinToNode);
      counted = false;
      continue;
    }
    const { path, joins } = way;
    const one = Math.min(...joins);
    for (const [pin, node] of drawn) if (joins.includes(node)) drawn.set(pin, one);
    counted = true;
    const wires = path
      .slice(1)
      .map((p, i): Wire => ({ id: nextId(), endpoints: [path[i] as Point, p] }));
    current = { ...current, wires: [...current.wires, ...wires] };
  }
  return { labels, stuck };
}

/**
 * A net label on a pin of every piece of each of the `nets`, the same name for one net. The ground gets ground symbols, which are one
 * net wherever they stand. Their pins are added to `declared`.
 */
function labelled(
  document: CircuitDocument,
  drawn: Connectivity["pinToNode"],
  declared: Map<string, Net>,
  nets: readonly Net[],
): CircuitDocument {
  const ids = new Set(document.components.map((c) => c.id));
  const names = new Set(document.components.map((c) => String(c.properties.WireName ?? "")));
  const unused = (taken: Set<string>, prefix: string): string => {
    let n = 1;
    while (taken.has(`${prefix}${n}`)) n++;
    taken.add(`${prefix}${n}`);
    return `${prefix}${n}`;
  };
  const labels: Component[] = [];
  for (const net of nets) {
    const ground = document.components.find(
      (c) => c.kind === "ground" && c.terminals.some((t) => netOfPin(declared, c, t) === net),
    );
    const WireName = ground ? "" : unused(names, "N");
    const pieces = new Set<number>();
    for (const c of document.components)
      for (const t of c.terminals) {
        const pin = pinKey({ componentId: c.id, terminalName: t.name });
        const piece = drawn.get(pin) as number;
        if (declared.get(pin) !== net || pieces.has(piece)) continue;
        pieces.add(piece);
        if (ground) {
          const id = unused(ids, ground.id);
          const [own] = ground.terminals;
          if (!own) continue;
          labels.push({
            ...ground,
            id,
            name: ground.name === ground.id ? id : ground.name,
            origin: t.position,
            terminals: [{ ...own, position: t.position }],
          });
          declared.set(pinKey({ componentId: id, terminalName: own.name }), net);
          continue;
        }
        const id = unused(ids, "NW");
        labels.push({
          id,
          name: id,
          kind: "named-wire",
          origin: t.position,
          rotation: 0,
          flipped: false,
          terminals: [{ name: "t", position: t.position }],
          properties: { WireName },
          sourceTypeName: null,
        });
        declared.set(pinKey({ componentId: id, terminalName: "t" }), net);
      }
  }
  return { ...document, components: [...document.components, ...labels] };
}

/** The way from one piece of the net to the nearest other, as its corners, and the two pieces. */
function route(
  document: CircuitDocument,
  drawn: Connectivity["pinToNode"],
  declared: Connectivity["pinToNode"],
  net: Net,
  clearOfText = false,
): { path: Point[]; joins: readonly [number, number] } | null {
  const pins = document.components.flatMap((c) =>
    c.terminals.map((t) => {
      const k = pinKey({ componentId: c.id, terminalName: t.name });
      return {
        at: t.position,
        net: declared.get(k) as Net,
        node: drawn.get(k) as number,
      };
    }),
  );
  // the piece a wire belongs to: by the points it shares with pins and other wires
  const nodeAt = new Map(pins.map((p) => [key(p.at), p.node]));
  for (let grew = true; grew; ) {
    grew = false;
    for (const { endpoints: ends } of document.wires) {
      const known =
        ends.map((p) => nodeAt.get(key(p))).find((n) => n !== undefined) ??
        document.wires
          .filter((o) => ends.some((p) => onBody(p, o.endpoints[0], o.endpoints[1])))
          .map((o) => nodeAt.get(key(o.endpoints[0])))
          .find((n) => n !== undefined);
      if (known === undefined) continue;
      for (const p of ends)
        if (!nodeAt.has(key(p))) {
          nodeAt.set(key(p), known);
          grew = true;
        }
    }
  }
  const nodes = new Set(pins.filter((p) => p.net === net).map((p) => p.node));
  const mine = (p: Point): boolean => nodes.has(nodeAt.get(key(p)) as number);
  const points = [...pins.map((p) => p.at), ...document.wires.flatMap((w) => [...w.endpoints])];
  const blocked = new Set(points.filter((p) => !mine(p)).map(key));
  const others = document.wires.filter((w) => !mine(w.endpoints[0]));

  // The lines a wire may run on: the grid, and one through every point there is, so none is stepped over unseen.
  const lines = (values: number[]): number[] => {
    let low = Number.POSITIVE_INFINITY;
    let high = Number.NEGATIVE_INFINITY;
    const between = new Set<number>();
    for (const v of values) {
      if (v < low) low = v;
      if (v > high) high = v;
      if (v % GRID !== 0) between.add(v);
    }
    const all: number[] = [];
    for (let v = Math.floor((low - MARGIN) / GRID) * GRID; v <= high + MARGIN; v += GRID)
      all.push(v);
    return between.size === 0 ? all : [...all, ...between].sort((a, b) => a - b);
  };
  const xs = lines(points.map((p) => p.x));
  const ys = lines(points.map((p) => p.y));
  const at = (i: number): Point => ({
    x: xs[i % xs.length] as number,
    y: ys[Math.floor(i / xs.length)] as number,
  });
  const xAt = new Map(xs.map((x, i) => [x, i]));
  const yAt = new Map(ys.map((y, i) => [y, i]));
  const index = (p: Point): number =>
    (yAt.get(p.y) as number) * xs.length + (xAt.get(p.x) as number);

  const size = xs.length * ys.length;
  // 1: another net's point. 2: on another net's wire, where a corner would join it. 4: in a part's body. 8: on another's leg. 16: on a part's text.
  const mark = new Uint8Array(size);
  const paint = (x0: number, x1: number, y0: number, y1: number, bit: number) => {
    for (let y = firstAt(ys, y0); y < ys.length && (ys[y] as number) <= y1; y++) {
      for (let x = firstAt(xs, x0); x < xs.length && (xs[x] as number) <= x1; x++)
        mark[y * xs.length + x] = (mark[y * xs.length + x] as number) | bit;
    }
  };
  for (const w of others) {
    const [a, b] = w.endpoints;
    if (a.x === b.x || a.y === b.y)
      paint(Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y), 2);
    else {
      // a slanted wire is on one place at most of each column it passes
      const [low, high] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
      for (let x = firstAt(xs, low); x < xs.length && (xs[x] as number) <= high; x++) {
        const px = xs[x] as number;
        const y = yAt.get(a.y + ((b.y - a.y) * (px - a.x)) / (b.x - a.x));
        if (y === undefined) continue;
        const i = y * xs.length + x;
        if (onBody(at(i), a, b)) mark[i] = (mark[i] as number) | 2;
      }
    }
  }
  for (const c of document.components) {
    if (c.terminals.length === 0) continue;
    const box = bodyOf(c);
    paint(box.x0, box.x1, box.y0, box.y1, 4);
    if (clearOfText) for (const t of textsOf(c)) paint(t.x0, t.x1, t.y0, t.y1, 16);
    for (const t of c.terminals) {
      if (netOfPin(declared, c, t) === net) continue;
      const p = t.position;
      const end = legOf(c, t);
      paint(
        Math.min(p.x, end.x),
        Math.max(p.x, end.x),
        Math.min(p.y, end.y),
        Math.max(p.y, end.y),
        8,
      );
    }
  }
  for (const p of points) if (blocked.has(key(p))) mark[index(p)] = (mark[index(p)] as number) | 1;

  // From every point of the piece with the fewest pins to any point of the net's other pieces, by the cheapest way.
  const few = [...nodes].sort(
    (a, b) =>
      pins.filter((p) => p.node === a).length - pins.filter((p) => p.node === b).length || a - b,
  )[0] as number;
  const ours = new Map<number, number>();
  for (const p of points) if (mine(p)) ours.set(index(p), nodeAt.get(key(p)) as number);
  for (const w of document.wires) {
    const [a, b] = w.endpoints;
    if (!mine(a) || (a.x !== b.x && a.y !== b.y)) continue;
    const [i, j] = [index(a), index(b)].sort((m, n) => m - n) as [number, number];
    const step = a.x === b.x ? xs.length : 1;
    for (let k = i + step; k < j; k += step)
      if (((mark[k] as number) & 11) === 0) ours.set(k, nodeAt.get(key(a)) as number);
  }

  // At least this far to go from a place: to the box round the other pieces. It steers the search and never changes what a way costs.
  const goal = { x0: size, x1: -1, y0: size, y1: -1 };
  for (const [i, node] of ours) {
    if (node === few) continue;
    const x = i % xs.length;
    const y = (i - x) / xs.length;
    goal.x0 = Math.min(goal.x0, x);
    goal.x1 = Math.max(goal.x1, x);
    goal.y0 = Math.min(goal.y0, y);
    goal.y1 = Math.max(goal.y1, y);
  }
  const outside = (values: readonly number[], from: number, to: number): number[] =>
    values.map((v) => Math.max((values[from] as number) - v, v - (values[to] as number), 0));
  const [goX, goY] =
    goal.x1 < 0
      ? [xs.map(() => 0), ys.map(() => 0)]
      : [outside(xs, goal.x0, goal.x1), outside(ys, goal.y0, goal.y1)];
  const toGo = (i: number): number => {
    const x = i % xs.length;
    return (goX[x] as number) + (goY[(i - x) / xs.length] as number);
  };

  const cost = new Float64Array(size * 4).fill(Number.POSITIVE_INFINITY);
  const from = new Int32Array(size * 4).fill(-1);
  const queue = new Heap();
  for (const [i, node] of ours) {
    if (node !== few) continue;
    for (let d = 0; d < 4; d++) {
      cost[i * 4 + d] = 0;
      queue.push(toGo(i), i * 4 + d);
    }
  }
  const step = [1, xs.length, -1, -xs.length];
  for (let top = queue.pop(); top; top = queue.pop()) {
    const state = top[1];
    const i = state >> 2;
    const spent = cost[state] as number;
    if (top[0] > spent + toGo(i)) continue;
    const d = state & 3;
    const node = ours.get(i);
    if (node !== undefined && node !== few) {
      const path: Point[] = [];
      for (let s = state; s !== -1; s = from[s] as number) path.push(at(s >> 2));
      return { path: cornersOf(path), joins: [few, node] };
    }
    const column = i % xs.length;
    const row = (i - column) / xs.length;
    for (let turn = 0; turn < 4; turn++) {
      if (turn === (d + 2) % 4 && spent > 0) continue;
      // a corner on another net's wire, or on another pin's leg, would join them
      if (turn !== d && spent > 0 && ((mark[i] as number) & 10) !== 0) continue;
      if ((turn === 0 && column === xs.length - 1) || (turn === 2 && column === 0)) continue;
      const next = i + (step[turn] as number);
      if (next < 0 || next >= size || ((mark[next] as number) & 1) !== 0) continue;
      const length =
        turn === 0 || turn === 2
          ? Math.abs((xs[column] as number) - (xs[next % xs.length] as number))
          : Math.abs((ys[row] as number) - (ys[turn === 1 ? row + 1 : row - 1] as number));
      const inPart = ((mark[i] as number) & (mark[next] as number) & 4) !== 0;
      const onText = ((mark[i] as number) & (mark[next] as number) & 16) !== 0;
      const total =
        spent +
        length * (inPart ? THROUGH_PART : onText ? THROUGH_TEXT : 1) +
        (turn !== d && spent > 0 ? BEND : 0) +
        (((mark[next] as number) & 2) !== 0 ? CROSSING : 0);
      const to = next * 4 + turn;
      if (total >= (cost[to] as number)) continue;
      cost[to] = total;
      from[to] = state;
      queue.push(total + toGo(next), to);
    }
  }
  return null;
}

/** The room a part's symbol takes: its pins, never thinner than a symbol is drawn. */
function bodyOf(c: Component) {
  const x = c.terminals.map((t) => t.position.x);
  const y = c.terminals.map((t) => t.position.y);
  const span = (values: number[]): [number, number] => {
    const low = Math.min(...values);
    const high = Math.max(...values);
    const middle = (low + high) / 2;
    return [Math.min(low, middle - HALF_BODY), Math.max(high, middle + HALF_BODY)];
  };
  const [x0, x1] = span(x);
  const [y0, y1] = span(y);
  return { x0, x1, y0, y1 };
}

/** About where the name and the value of a part with two pins are drawn: at its sides when it stands, above and below when it lies. */
function textsOf(c: Component) {
  const [a, b] = c.terminals;
  if (!a || !b || c.terminals.length !== 2 || c.kind === "jack") return [];
  const { x, y } = c.origin;
  const name = c.name.length * 7;
  if (a.position.x === b.position.x)
    return [
      { x0: x + 12, x1: x + 14 + name, y0: y - 7, y1: y + 7 },
      { x0: x - 36, x1: x - 12, y0: y - 7, y1: y + 7 },
    ];
  return [
    { x0: x - name / 2, x1: x + name / 2, y0: y - 20, y1: y - 9 },
    { x0: x - name / 2, x1: x + name / 2, y0: y + 9, y1: y + 20 },
  ];
}

/** The place of the first of the sorted `lines` that is not before `v`. */
function firstAt(lines: readonly number[], v: number): number {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((lines[middle] as number) < v) low = middle + 1;
    else high = middle;
  }
  return low;
}

const cornersOf = (path: readonly Point[]): Point[] =>
  path.filter((p, i) => {
    const a = path[i - 1];
    const b = path[i + 1];
    return !a || !b || !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });

/** The least first. */
class Heap {
  private items: [number, number][] = [];
  push(cost: number, state: number) {
    const items = this.items;
    let i = items.push([cost, state]) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if ((items[up] as [number, number])[0] <= cost) break;
      items[i] = items[up] as [number, number];
      i = up;
    }
    items[i] = [cost, state];
  }
  pop(): [number, number] | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (!top || !last || items.length === 0) return top;
    let i = 0;
    for (;;) {
      let down = 2 * i + 1;
      if (down >= items.length) break;
      if (
        down + 1 < items.length &&
        (items[down + 1] as [number, number])[0] < (items[down] as [number, number])[0]
      )
        down++;
      if ((items[down] as [number, number])[0] >= last[0]) break;
      items[i] = items[down] as [number, number];
      i = down;
    }
    items[i] = last;
    return top;
  }
}
