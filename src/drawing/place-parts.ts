// Copied from the website's schematic editor by scripts/sync-drawing.ts. Do not edit here.
import type { CircuitDocument, Component, Connectivity, Point } from "@vessel-dsp/core";
import { pinKey } from "@vessel-dsp/core";
import { partRoles } from "./part-roles.js";

/**
 * Parts put where a person would draw them, from what is joined to what: the signal runs left to right, stage by stage (`partRoles`);
 * a part between two others lies flat, one to the ground or the supply stands; what belongs to a stage is beside its device; no part
 * or its text stands on another. Then the wires are short and mostly straight, which is what makes a drawing readable.
 *
 * It is a search (simulated annealing) from a first guess by stage, with its own random numbers from `seed`, so the same circuit is
 * always drawn the same way. `effort` is how long it looks, 1 in full. Nothing here joins anything.
 */
export type Way = { rotation: Component["rotation"]; flipped: boolean; pins: readonly Point[] };
export type Placeable = { part: Component; ways: readonly Way[] };
type PlaceNets = {
  declared: Connectivity["pinToNode"];
  ground: ReadonlySet<number>;
  supply: ReadonlySet<number>;
};

const GRID = 10;
/** How far apart two stages start. */
const STAGE = 220;
/** What a wire costs for every bend it must have, in units of its length. */
const BENT = 28;
const OVERLAP = 6;
/** A screen and a sheet of paper are wider than they are high, so a wire up or down costs more than one across. */
const UPRIGHT = 1.35;
/** A net with this many pins or more is a bus: it is long wherever its parts are. */
const BUS = 7;

type Box = { x0: number; y0: number; x1: number; y1: number };
/** `out`: the way each pin points, away from its part. */
type WayOf = Way & { box: Box; cost: number; out: readonly Point[] };
type Item = {
  ways: WayOf[];
  nets: number[];
  /** The pins on each of `nets`, as places in `Way.pins`. */
  pins: { net: number; pin: number }[];
  home: number;
  order: number;
  x: number;
  y: number;
  way: number;
};

export function placeParts(
  items: readonly Placeable[],
  { declared, ground, supply }: PlaceNets,
  seed: number,
  effort = 1,
): { parts: readonly Component[]; cost: number } {
  const netOf = (c: Component, name: string): number | undefined =>
    declared.get(pinKey({ componentId: c.id, terminalName: name }));
  const parts = items.map((i) => i.part);
  const random = randomFrom(seed);

  // What each part is for. The roles take net 0 for the ground.
  const roles = partRoles(
    { components: parts, wires: [] } as unknown as CircuitDocument,
    new Map([...declared].map(([pin, net]) => [pin, ground.has(net) ? 0 : net + 1])),
    { sections: true },
  );
  const blockOf = new Map(roles.blocks.map((b) => [b.id, b]));
  const indexOf = new Map(parts.map((c, i) => [c.id, i]));
  const signal = roles.blocks.filter((b) => b.kind !== "power");
  const column = new Map(signal.map((b, i) => [b.id, i + 1]));
  const last = signal.length + 1;

  const size = new Map<number, number>();
  for (const c of parts)
    for (const t of c.terminals) {
      const net = netOf(c, t.name);
      if (net !== undefined) size.set(net, (size.get(net) ?? 0) + 1);
    }
  const weight = (net: number): number =>
    supply.has(net) ? 0.35 : (size.get(net) ?? 0) >= BUS ? 0.5 : 1;

  // a part that belongs to no stage, or is joined to nothing, stays near the biggest part instead of anywhere
  const biggest = parts.reduce(
    (most, c, i) => (c.terminals.length > (parts[most]?.terminals.length ?? 0) ? i : most),
    0,
  );
  const all: Item[] = items.map(({ part: c, ways }, i) => {
    const pins = c.terminals.flatMap((t, pin) => {
      const net = netOf(c, t.name);
      return net === undefined || ground.has(net) || (size.get(net) ?? 0) < 2 ? [] : [{ net, pin }];
    });
    const block = blockOf.get(roles.of.get(c.id)?.block ?? "");
    const isJack = c.kind === "jack";
    const out = isJack && /out|speaker/i.test(`${c.name} ${c.id} ${c.properties.Role ?? ""}`);
    const order = isJack ? (out ? last : 0) : block ? (column.get(block.id) ?? -1) : -1;
    const device = block?.devices[0];
    const own = device !== undefined && device !== c.id ? (indexOf.get(device) ?? -1) : -1;
    const loose = order < 0 || pins.length === 0;
    const home = own < 0 && loose && i !== biggest ? biggest : own;
    return {
      ways: ways.map((w) => wayOf(c, w, (pin) => netOf(c, c.terminals[pin]?.name ?? ""))),
      nets: [...new Set(pins.map((p) => p.net))],
      pins,
      home,
      order,
      x: snap(order < 0 ? (i % 6) * 120 : order * STAGE + (random() - 0.5) * STAGE),
      y: snap(order < 0 ? 520 + Math.floor(i / 6) * 20 : (random() - 0.5) * 300),
      way: 0,
    };
  });

  function wayOf(c: Component, w: Way, netAt: (pin: number) => number | undefined): WayOf {
    let cost = 0;
    const two = w.pins.length === 2;
    const flat = two && (w.pins[0] as Point).y === (w.pins[1] as Point).y;
    w.pins.forEach((p, pin) => {
      const net = netAt(pin);
      if (net === undefined) return;
      if (ground.has(net)) cost += p.y > 0 ? 0 : two ? 400 : 60;
      if (supply.has(net)) cost += p.y < 0 ? 0 : two ? 150 : 60;
    });
    if (two && !flat && c.kind !== "jack") {
      const rails = w.pins.some((_, pin) => {
        const net = netAt(pin);
        return net !== undefined && (ground.has(net) || supply.has(net));
      });
      if (!rails) cost += 30;
    }
    if (w.flipped) cost += 15;
    // the symbol, its name and value, a ground symbol under it, and a lane for a wire
    const xs = w.pins.map((p) => p.x);
    const ys = w.pins.map((p) => p.y);
    const text = Math.max(c.name.length, 4) * 6 + 8;
    const lane = two ? 12 : c.terminals.length > 5 ? 40 : 20;
    const grounded = w.pins.some((_, pin) => ground.has(netAt(pin) ?? -1));
    const side = two && !flat ? [34, text + 8] : two ? [lane, lane] : [lane, lane];
    const box = {
      x0: Math.min(...xs, 0) - (side[0] as number),
      x1: Math.max(...xs, 0) + (side[1] as number),
      y0: Math.min(...ys) - (flat ? 24 : lane),
      y1: Math.max(...ys) + (flat ? 24 : lane) + (grounded ? 26 : 0),
    };
    if (flat) {
      const over = Math.max(0, text / 2 - 20);
      box.x0 = Math.min(box.x0, -20 - over);
      box.x1 = Math.max(box.x1, 20 + over);
    }
    return { ...w, box, cost, out: outwards(w.pins) };
  }

  const onNet = new Map<number, { item: number; pin: number }[]>();
  all.forEach((item, i) => {
    for (const { net, pin } of item.pins)
      onNet.set(net, [...(onNet.get(net) ?? []), { item: i, pin }]);
  });
  const wayIn = (i: number): WayOf => {
    const item = all[i] as Item;
    return item.ways[item.way] as WayOf;
  };

  // One set of places for the pins of a net, used again each time: this runs some hundred thousand times.
  const most = Math.max(1, ...[...onNet.values()].map((on) => on.length));
  const px = new Float64Array(most);
  const py = new Float64Array(most);

  /** What the wires of a net take: the box round its pins, and the turns each pin needs to reach another. */
  const netCost = (net: number): number => {
    const on = onNet.get(net) ?? [];
    const n = on.length;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let k = 0; k < n; k++) {
      const { item, pin } = on[k] as { item: number; pin: number };
      const p = wayIn(item).pins[pin] as Point;
      const x = (all[item] as Item).x + p.x;
      const y = (all[item] as Item).y + p.y;
      px[k] = x;
      py[k] = y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    let bends = 0;
    for (let i = 0; i < n; i++) {
      const { item, pin } = on[i] as { item: number; pin: number };
      const d = wayIn(item).out[pin] as Point;
      // straight to another pin; or round one corner; or it must turn back first
      let least = 2;
      for (let j = 0; j < n && least > 0; j++) {
        if (i === j) continue;
        const dx = (px[j] as number) - (px[i] as number);
        const dy = (py[j] as number) - (py[i] as number);
        const ahead = dx * d.x + dy * d.y;
        if (ahead > 0) least = Math.min(least, (d.x === 0 ? dx : dy) === 0 ? 0 : 1);
        else if (ahead === 0) least = Math.min(least, 1.5);
      }
      bends += least;
    }
    const spread = n > 3 ? Math.min(x1 - x0, y1 - y0) * (n - 3) * 0.15 : 0;
    return weight(net) * (x1 - x0 + (y1 - y0) * UPRIGHT + spread + bends * BENT);
  };
  const now = new Map([...onNet.keys()].map((net) => [net, netCost(net)]));

  /** How much of part `i`, with its text, lies on the others. */
  const overlaps = (i: number): number => {
    const a = all[i] as Item;
    const p = wayIn(i).box;
    const [x0, x1, y0, y1] = [a.x + p.x0, a.x + p.x1, a.y + p.y0, a.y + p.y1];
    let sum = 0;
    for (let j = 0; j < all.length; j++) {
      if (j === i) continue;
      const b = all[j] as Item;
      const q = (b.ways[b.way] as WayOf).box;
      const w = Math.min(x1, b.x + q.x1) - Math.max(x0, b.x + q.x0);
      if (w <= 0) continue;
      const h = Math.min(y1, b.y + q.y1) - Math.max(y0, b.y + q.y0);
      if (h > 0) sum += 60 + Math.min(w, h) * OVERLAP;
    }
    return sum;
  };
  const devices = all.flatMap((item, i) => (item.order >= 0 && item.home < 0 ? [i] : []));
  /** What one part's own place costs, without its wires. */
  const ownCost = (i: number, pressure: number): number => {
    const a = all[i] as Item;
    let sum = wayIn(i).cost + overlaps(i) * pressure;
    const home = all[a.home];
    if (home) sum += 0.25 * (Math.abs(a.x - home.x) + Math.abs(a.y - home.y));
    if (a.order < 0) return sum;
    const jack = a.order === 0 || a.order === last;
    for (const j of devices) {
      if (j === i) continue;
      const b = all[j] as Item;
      // the stages in the order the signal passes them, along one line
      if (a.home < 0 && Math.abs(a.order - b.order) === 1) {
        const ahead = (b.x - a.x) * (b.order - a.order);
        sum += Math.max(0, 120 - ahead) * 1.2 + Math.abs(a.y - b.y) * 0.5;
        sum += Math.max(0, ahead - 2 * STAGE) * 0.5;
      }
      if (jack) sum += Math.max(0, (a.order === 0 ? a.x - b.x : b.x - a.x) + 60) * 0.4;
    }
    return sum;
  };

  const steps = Math.min(600_000, 40_000 + all.length * 5_000) * effort;
  const [hot, cold] = [260, 3];
  for (let step = 0; step < steps; step++) {
    const done = step / steps;
    const heat = hot * (cold / hot) ** done;
    const pressure = 0.15 + done * 1.6;
    const i = Math.floor(random() * all.length);
    const a = all[i] as Item;
    if (a.ways.length === 0) continue;
    const { x, y, way } = a;
    let to = { x, y, way };
    let j = -1;
    const kind = random();
    if (kind < 0.42 && a.pins.length > 0) {
      // one of its pins in line with another of the same net
      const mine = a.pins[Math.floor(random() * a.pins.length)] as { net: number; pin: number };
      const on = onNet.get(mine.net) ?? [];
      const other = on[Math.floor(random() * on.length)];
      if (!other || other.item === i) continue;
      const p = wayIn(other.item).pins[other.pin] as Point;
      const goal = {
        x: (all[other.item] as Item).x + p.x,
        y: (all[other.item] as Item).y + p.y,
      };
      if (random() < 0.3 && a.ways.length > 1) to.way = Math.floor(random() * a.ways.length);
      const from = (a.ways[to.way] as WayOf).pins[mine.pin] as Point;
      const reach = (40 + random() * (80 + 300 * (1 - done))) * (random() < 0.5 ? -1 : 1);
      if (random() < 0.5) {
        to.y = goal.y - from.y;
        if (random() < 0.6) to.x = snap(goal.x - from.x + reach);
      } else {
        to.x = goal.x - from.x;
        if (random() < 0.6) to.y = snap(goal.y - from.y + reach);
      }
    } else if (kind < 0.55 && a.ways.length > 1) {
      to.way = Math.floor(random() * a.ways.length);
    } else if (kind < 0.65) {
      j = Math.floor(random() * all.length);
      if (j === i) continue;
      const b = all[j] as Item;
      to = { x: b.x, y: b.y, way };
    } else {
      const reach = 20 + 320 * (1 - done) ** 2;
      to.x = snap(x + (random() - 0.5) * 2 * reach);
      to.y = snap(y + (random() - 0.5) * 2 * reach);
    }
    if (to.x === x && to.y === y && to.way === way) continue;
    const b = all[j];
    const nets = b ? [...new Set([...a.nets, ...b.nets])] : a.nets;
    let change = -ownCost(i, pressure) - (b ? ownCost(j, pressure) : 0);
    for (const net of nets) change -= now.get(net) as number;
    const limit = -heat * Math.log(random());
    Object.assign(a, to);
    if (b) Object.assign(b, { x, y });
    change += ownCost(i, pressure) + (b ? ownCost(j, pressure) : 0);
    const next: number[] = [];
    // the wires only add to it, so a move that is too dear already is not looked at further
    for (const net of nets) {
      if (change > limit) break;
      const c = netCost(net);
      next.push(c);
      change += c;
    }
    if (change > limit) {
      if (b) Object.assign(b, { x: to.x, y: to.y });
      Object.assign(a, { x, y, way });
    } else {
      for (const [k, net] of nets.entries()) now.set(net, next[k] as number);
    }
  }

  let cost = 0;
  for (const net of now.values()) cost += net;
  all.forEach((_, i) => {
    cost += ownCost(i, 2);
  });
  const placed = all.map((item, i) => {
    const c = parts[i] as Component;
    const way = item.ways[item.way] as WayOf;
    return {
      ...c,
      origin: { x: item.x, y: item.y },
      rotation: way.rotation,
      flipped: way.flipped,
      terminals: c.terminals.map((t, pin) => {
        const p = way.pins[pin] as Point;
        return { ...t, position: { x: item.x + p.x, y: item.y + p.y } };
      }),
    };
  });
  return { parts: placed, cost };
}

/** The way each pin of a part points: out of the side it is nearest to. */
function outwards(pins: readonly Point[]): Point[] {
  const xs = pins.map((p) => p.x);
  const ys = pins.map((p) => p.y);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  return pins.map((p) => {
    const sides: [number, Point][] = [
      [x1 > x0 ? p.x - x0 : Infinity, { x: -1, y: 0 }],
      [x1 > x0 ? x1 - p.x : Infinity, { x: 1, y: 0 }],
      [y1 > y0 ? p.y - y0 : Infinity, { x: 0, y: -1 }],
      [y1 > y0 ? y1 - p.y : Infinity, { x: 0, y: 1 }],
    ];
    return (sides.sort((a, b) => a[0] - b[0])[0] as [number, Point])[1];
  });
}

const snap = (v: number): number => Math.round(v / GRID) * GRID;

/** Numbers from 0 to 1 that look random and are the same for the same seed (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
