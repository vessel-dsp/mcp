// Copied from the website's schematic editor by scripts/sync-drawing.ts. Do not edit here.
/**
 * What each part of a circuit is for, from the circuit alone: the stages a signal passes (an op-amp section, a transistor, a chip) in the
 * order it passes them, and each passive part's job in its stage. No drawing is read, and no voltages. The rule is the one the board
 * solvers' `tools/vero/blocks.py` uses, on the schematic's own named terminals (base, collector, inverting ...), with the supply and
 * ground sides told apart (a collector load, a pull-down, a supply filter), since that is what decides where a person puts a part.
 *
 *   1. Devices and their terminals: an op-amp's inverting and non-inverting inputs and output; a transistor's or valve's control
 *      terminal (base, gate, grid) as its input, collector/drain/plate as its output, emitter/source/cathode as its shunt. Any other
 *      chip is one stage whose every pin is a terminal.
 *   2. Without the devices and the supply and ground nets, the nets that touch a device terminal are PORTS. The passive parts join
 *      into groups through the nets that are not ports.
 *   3. A group on the ports of one stage is that stage's. One from an earlier stage's output to a later stage's input is a coupling
 *      (it goes to the stage it feeds), or with `TONE_MIN` parts or more a filter of its own (a tone stack). One on no port is power.
 *   4. The parts on the input jack's own net are the input block. A divider from both rails that holds an op-amp's non-inverting
 *      input, and its cap, is the bias reference.
 *   5. Signal order: steps from the input jack's net, across a part or a closed-or-open switch, or through a device from its input
 *      to its output. A device's output net met across a part (from the wrong side: a feedback resistor, the bypass link) is not
 *      walked on from, and a switch pole on the output jack passes nothing, so true bypass does not put the last stage first.
 */
import { type CircuitDocument, type Component, parseQuantity } from "@vessel-dsp/core";
import type { PinNets } from "./net-values.js";

/** An interstage network of at least this many parts is a filter of its own. */
export const TONE_MIN = 5;

export type PartRole =
  | "device"
  | "input-coupling"
  | "pull-down"
  | "input"
  | "bias"
  | "supply-filter"
  | "supply-protection"
  | "power"
  | "feedback"
  | "gain"
  | "input-network"
  | "collector-load"
  | "emitter"
  | "emitter-bypass"
  | "coupling"
  | "clipping"
  | "tone"
  | "output"
  | "switch"
  | "indicator"
  | "load"
  | "stage";

export interface RoleBlock {
  /** `S1`, `S2` ... in signal order, `filter1` ..., `input`, `output`, `power`. */
  id: string;
  kind: "stage" | "filter" | "input" | "output" | "power";
  /** The devices of a stage (two directly coupled transistors are one stage). */
  devices: readonly string[];
  /** Its parts, the devices included. */
  parts: readonly string[];
  /** Its place in the signal's order, from 0; the power block is last. */
  order: number;
}

export interface PartRoles {
  blocks: readonly RoleBlock[];
  /** Part id to its role and the block it belongs to (a chip with two sections: its first; a switch: none). */
  of: ReadonlyMap<string, { role: PartRole; block: string | null }>;
  /** False when the circuit has no input jack to order the stages from: they are in the file's order. */
  ordered: boolean;
}

type Port = "in" | "inm" | "inp" | "out" | "shunt" | "pin";
const INPUTS: readonly Port[] = ["in", "inm", "inp"];

interface Stage {
  name: string;
  devices: string[];
  kind: "gain" | "transistor" | "chip";
  ports: [Port, number][];
  rank: number;
}

const PASSIVE = new Set([
  "resistor",
  "capacitor",
  "diode",
  "led",
  "zener",
  "inductor",
  "potentiometer",
  "variable-resistor",
  "thermistor",
  "trimmer",
  "ldr",
  "photoresistor",
  "transformer",
  "coil",
  "ferrite",
]);
const NOT_PARTS = new Set(["ground", "rail", "battery", "jack", "label", "port", "named-wire"]);
const DIODES = new Set(["diode", "led", "zener"]);
const SWITCHES = new Set(["switch", "dip-switch"]);

const said = (c: Component): string => `${c.sourceTypeName ?? ""} ${c.name ?? ""}`;
/** What a jack is for: its name, or the role it was given (a jack named V1 is an input by its `Role` alone). */
const jackRole = (c: Component): string =>
  `${said(c)} ${c.properties?.Role ?? ""} ${c.properties?.AudioRole ?? ""}`;
/** The least capacitor that holds a bias reference still, F; one of no known value may be one. */
const HOLDS_F = 1e-7;
const holds = (c: Component): boolean => {
  const given: unknown = c.properties?.Capacitance;
  const farads =
    typeof given === "object" && given !== null && "value" in given
      ? Number(given.value)
      : parseQuantity(String(given ?? ""))?.value;
  return !farads || !Number.isFinite(farads) || farads >= HOLDS_F * 0.99;
};
const word = (t: Component["terminals"][number]): string =>
  `${t.role ?? ""} ${t.name}`.toLowerCase();

/** A terminal's place on a device: null for a supply pin or one that is not a signal terminal. */
function devicePort(kind: string, t: Component["terminals"][number]): Port | "supply" | null {
  const w = word(t);
  if (kind === "opamp") {
    if (/supply|vcc|vee|vplus|vminus|v\+|v-$/.test(w)) return "supply";
    if (/noninverting|non_inverting|vin\+|^ ?positive| positive$/.test(w)) return "inp";
    if (/inverting|vin-|negative/.test(w)) return "inm";
    if (/out/.test(w)) return "out";
    return null;
  }
  if (/\b(base|gate|grid)\b/.test(w)) return "in";
  if (/\b(collector|drain|plate|anode)\b/.test(w)) return "out";
  if (/\b(emitter|source|cathode)\b/.test(w)) return "shunt";
  return null;
}

const THREE_LEAD = /^(bjt|jfet|mosfet|triode|pentode|transistor|tube)/;

/**
 * The roles of a circuit's parts. `nets` is `netsOf(text)`: the net of every pin, ground being net 0. `sections` (the schematic's areas) takes the
 * parts before the first stage into the input block and the ones after the last stage's coupling capacitor into an output block (the user,
 * 2026-12-27: "input network and gain stages are same color?"); without it they stay with their stage, which is how the board solvers place them.
 * With `sections` too (2026-12-28), and for the same reason not without it: a bias reference that reaches its input through a resistor is found, the
 * network of a circuit with no device is not the supply, a tone stack behind a stage is a filter of its own, and a jack's `Role` counts.
 */
export function partRoles(
  document: CircuitDocument,
  nets: PinNets,
  { sections = false }: { sections?: boolean } = {},
): PartRoles {
  const netOf = (c: Component, t: Component["terminals"][number]): number | undefined =>
    nets.get(`${c.id}:${t.name}`);
  const components = [...document.components].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );

  // supply and ground
  const ground = new Set<number>([0]);
  const supply = new Set<number>();
  const inNets: number[] = [];
  const outNets = new Set<number>();
  for (const c of components) {
    for (const t of c.terminals) {
      const n = netOf(c, t);
      if (n === undefined) continue;
      if (c.kind === "ground") ground.add(n);
      else if (c.kind === "rail") supply.add(n);
      else if (c.kind === "battery") (/neg/.test(word(t)) ? ground : supply).add(n);
      else if (c.kind === "jack" && /tip/.test(word(t))) {
        const is = sections ? jackRole(c) : said(c);
        if (/input/i.test(is)) inNets.push(n);
        else if (/output|speaker/i.test(is)) outNets.add(n);
      }
    }
  }

  // The supply after its protection diode and filter is the supply too: across a series diode, or a resistor, from a supply net to a
  // net with a capacitor to ground and no resistor to ground (that would be a divider: a bias reference, not a rail).
  const twoNets = (c: Component): number[] => [
    ...new Set(c.terminals.map((t) => netOf(c, t)).filter((n): n is number => n !== undefined)),
  ];
  const toGround = (n: number, kind: string): boolean =>
    components.some((c) => {
      if (c.kind !== kind || c.terminals.length !== 2) return false;
      const on = twoNets(c);
      return on.includes(n) && on.some((m) => ground.has(m));
    });
  for (let grew = true; grew; ) {
    grew = false;
    for (const c of components) {
      if ((c.kind !== "diode" && c.kind !== "resistor") || c.terminals.length !== 2) continue;
      const on = twoNets(c);
      const from = on.find((n) => supply.has(n));
      const to = on.find((n) => !supply.has(n) && !ground.has(n));
      if (from === undefined || to === undefined || on.length !== 2) continue;
      // a diode that points out of the supply (reverse-polarity protection) carries it on whatever follows
      const out =
        c.kind === "diode" &&
        c.terminals.some((t) => /anode/.test(word(t)) && netOf(c, t) === from);
      if (!out && (!toGround(to, "capacitor") || toGround(to, "resistor"))) continue;
      supply.add(to);
      grew = true;
    }
  }

  // 1. devices
  const stages: Stage[] = [];
  const taken = new Set<string>();
  for (const c of components) {
    if (
      c.terminals.length < 2 ||
      NOT_PARTS.has(c.kind) ||
      PASSIVE.has(c.kind) ||
      SWITCHES.has(c.kind)
    )
      continue;
    const ports: [Port, number][] = [];
    if (c.kind === "opamp" || THREE_LEAD.test(c.kind)) {
      for (const t of c.terminals) {
        const n = netOf(c, t);
        const p = devicePort(c.kind, t);
        if (n === undefined || p === null) continue;
        if (p === "supply") (ground.has(n) ? ground : supply).add(n);
        else ports.push([p, n]);
      }
      stages.push({
        name: c.id,
        devices: [c.id],
        kind: c.kind === "opamp" ? "gain" : "transistor",
        ports,
        rank: 99,
      });
    } else {
      for (const t of c.terminals) {
        const n = netOf(c, t);
        if (n !== undefined) ports.push(["pin", n]);
      }
      stages.push({ name: c.id, devices: [c.id], kind: "chip", ports, rank: 99 });
    }
    taken.add(c.id);
  }

  // A bias reference behind a resistor: a net of no device and no jack, held between the rails by two resistors and still by a capacitor. To the signal
  // it is ground, so what hangs on it (the feed resistor, a gain leg) belongs to its own stage.
  const reference = new Set<string>();
  if (sections) {
    const held = new Set([
      ...inNets,
      ...outNets,
      ...stages.flatMap((s) => s.ports.map(([, n]) => n)),
    ]);
    const nets = new Set(components.flatMap(twoNets));
    const found: number[] = [];
    for (const n of nets) {
      if (held.has(n) || ground.has(n) || supply.has(n)) continue;
      const on = components.filter((c) => c.terminals.length === 2 && twoNets(c).includes(n));
      const to = (rail: ReadonlySet<number>, kind: string) =>
        on.filter((c) => c.kind === kind && twoNets(c).some((m) => rail.has(m)));
      const caps = [...to(ground, "capacitor"), ...to(supply, "capacitor")];
      const [up, down] = [to(supply, "resistor"), to(ground, "resistor")];
      if (!up.length || !down.length || !caps.some(holds)) continue;
      found.push(n);
      for (const c of [...up, ...down, ...caps]) reference.add(c.id);
    }
    for (const n of found) ground.add(n);
  }
  const glob = (n: number): boolean => ground.has(n) || supply.has(n);

  const ports = new Map<number, { stage: Stage; port: Port }[]>();
  for (const st of stages)
    for (const [port, n] of st.ports) {
      if (glob(n)) continue;
      const held = ports.get(n) ?? [];
      held.push({ stage: st, port });
      ports.set(n, held);
    }

  let passive = components.filter((c) => PASSIVE.has(c.kind) && c.terminals.length >= 2);
  const byId = new Map(components.map((c) => [c.id, c]));
  const allNets = new Map<string, number[]>();
  const netsOfPart = new Map<string, number[]>();
  for (const c of passive) {
    const all = [
      ...new Set(c.terminals.map((t) => netOf(c, t)).filter((n): n is number => n !== undefined)),
    ];
    allNets.set(c.id, all);
    netsOfPart.set(
      c.id,
      all.filter((n) => !glob(n)).sort((a, b) => a - b),
    );
  }
  const signal = (id: string): number[] => netsOfPart.get(id) ?? [];
  const onSupply = (id: string): boolean => (allNets.get(id) ?? []).some((n) => supply.has(n));
  const onGround = (id: string): boolean => (allNets.get(id) ?? []).some((n) => ground.has(n));

  // 4b. the bias reference: resistors from an op-amp's non-inverting input to both rails, and the caps from that net to a rail
  const vref = new Set<string>(reference);
  for (const [n, held] of ports) {
    if (!held.some((h) => h.port === "inp" && h.stage.kind === "gain")) continue;
    const side = passive.filter(
      (c) =>
        (c.kind === "resistor" || c.kind === "capacitor") &&
        signal(c.id).length === 1 &&
        signal(c.id)[0] === n &&
        (onSupply(c.id) || onGround(c.id)),
    );
    const rs = side.filter((c) => c.kind === "resistor");
    if (rs.some((c) => onSupply(c.id)) && rs.some((c) => onGround(c.id)))
      for (const c of side) vref.add(c.id);
  }
  passive = passive.filter((c) => !vref.has(c.id));

  // 5. signal order
  const adj = new Map<number, Set<number>>();
  const through = new Map<number, Set<number>>();
  const join = (map: Map<number, Set<number>>, a: number, b: number) => {
    if (!map.has(a)) map.set(a, new Set());
    map.get(a)?.add(b);
  };
  for (const c of passive)
    for (const a of signal(c.id)) for (const b of signal(c.id)) join(adj, a, b);
  // A switch passes the signal between its common and its throws, not from throw to throw; one with no common passes it between
  // all its pins. A net of switch pins alone is a bypass link: the signal's order is the effect's, so nothing passes along it.
  const pinCount = new Map<number, number>();
  const switchPins = new Map<number, number>();
  for (const c of components)
    for (const t of c.terminals) {
      const n = netOf(c, t);
      if (n === undefined) continue;
      pinCount.set(n, (pinCount.get(n) ?? 0) + 1);
      if (SWITCHES.has(c.kind)) switchPins.set(n, (switchPins.get(n) ?? 0) + 1);
    }
  const link = (n: number): boolean => pinCount.get(n) === switchPins.get(n);
  const switchPaths: [number, number][] = []; // from a common to a throw
  for (const c of components) {
    if (!SWITCHES.has(c.kind)) continue;
    const pins = c.terminals
      .map((t) => ({ n: netOf(c, t), common: /common|pole/.test(word(t)) }))
      .filter(
        (x): x is { n: number; common: boolean } => x.n !== undefined && !glob(x.n) && !link(x.n),
      );
    if (pins.some((x) => outNets.has(x.n))) continue; // the pole on the output jack
    const commons = pins.filter((x) => x.common);
    for (const a of commons.length ? commons : pins)
      for (const b of pins)
        if (a.n !== b.n && (commons.length === 0 || !b.common)) switchPaths.push([a.n, b.n]);
  }
  for (const [a, b] of switchPaths) {
    join(adj, a, b);
    join(adj, b, a);
  }
  const driven = new Set<number>();
  for (const st of stages) {
    let ins = st.ports.filter(([p, n]) => INPUTS.includes(p) && !glob(n)).map(([, n]) => n);
    let outs = st.ports.filter(([p, n]) => !INPUTS.includes(p) && !glob(n)).map(([, n]) => n);
    if (st.kind === "chip") ins = outs = [...ins, ...outs];
    else for (const n of outs) driven.add(n);
    for (const a of ins) for (const b of outs) join(through, a, b);
  }
  const dist = new Map<number, number>();
  const queue: number[] = [];
  const reach = (n: number, d: number) => {
    if (dist.has(n)) return;
    dist.set(n, d);
    queue.push(n);
  };
  for (const n of inNets) if (!glob(n)) reach(n, 0);
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i] as number;
    const d = (dist.get(n) ?? 0) + 1;
    for (const m of [...(through.get(n) ?? [])].sort((a, b) => a - b)) reach(m, d);
    for (const m of [...(adj.get(n) ?? [])].sort((a, b) => a - b))
      if (!driven.has(m) && !outNets.has(m)) reach(m, d);
  }
  const ordered = inNets.length > 0;
  stages.forEach((st, i) => {
    const want = st.kind === "chip" ? st.ports : st.ports.filter(([p]) => INPUTS.includes(p));
    const ds = want.map(([, n]) => dist.get(n)).filter((d): d is number => d !== undefined);
    st.rank = ds.length ? Math.min(...ds) : 99 + i;
  });
  const before = (a: Stage, b: Stage): number =>
    a.rank - b.rank || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

  // directly coupled devices are one stage: an output (or emitter) net that is another device's input, with no part between
  const lead = new Map<Stage, Stage>(stages.map((s) => [s, s]));
  const top = (s: Stage): Stage => {
    let x = s;
    while (lead.get(x) !== x) x = lead.get(x) as Stage;
    return x;
  };
  for (const n of [...ports.keys()].sort((a, b) => a - b)) {
    const held = ports.get(n) ?? [];
    const drive = held.filter((h) => !INPUTS.includes(h.port) && h.stage.kind !== "chip");
    const feed = held.filter((h) => INPUTS.includes(h.port) && h.stage.kind !== "chip");
    for (const a of drive)
      for (const b of feed) {
        const ra = top(a.stage);
        const rb = top(b.stage);
        if (ra === rb) continue;
        const [keep, gone] = before(ra, rb) <= 0 ? [ra, rb] : [rb, ra];
        keep.devices.push(...gone.devices);
        lead.set(gone, keep);
      }
  }
  const merged = [...new Set(stages.map(top))].sort(before);
  for (const [n, held] of ports) {
    const seen = new Map<string, { stage: Stage; port: Port }>();
    for (const h of held)
      seen.set(`${top(h.stage).name}|${h.port}`, { stage: top(h.stage), port: h.port });
    ports.set(n, [...seen.values()]);
  }
  merged.forEach((st, i) => {
    st.name = `S${i + 1}`;
  });

  // 4. the input block
  const inReach = new Set(inNets.filter((n) => !glob(n)));
  for (let grew = true; grew; ) {
    grew = false;
    for (const [from, to] of switchPaths)
      if (inReach.has(from) && !inReach.has(to)) {
        inReach.add(to);
        grew = true;
      }
  }
  const inSet = new Set([...inReach].filter((n) => !ports.has(n)));
  const inputParts = passive.filter((c) => signal(c.id).some((n) => inSet.has(n)));
  const inputIds = new Set(inputParts.map((c) => c.id));
  passive = passive.filter((c) => !inputIds.has(c.id));

  // 2. groups: passive parts joined through nets that are not ports
  const parent = new Map<string, string>(passive.map((c) => [c.id, c.id]));
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r) as string;
    parent.set(x, r);
    return r;
  };
  const first = new Map<number, string>();
  for (const c of passive)
    for (const n of signal(c.id)) {
      if (ports.has(n)) continue;
      const f = first.get(n);
      if (f === undefined) first.set(n, c.id);
      else parent.set(find(c.id), find(f));
    }
  const groups = new Map<string, string[]>();
  for (const c of passive) {
    const r = find(c.id);
    groups.set(r, [...(groups.get(r) ?? []), c.id]);
  }
  const touched = (ids: readonly string[]): Map<Stage, Set<Port>> => {
    const t = new Map<Stage, Set<Port>>();
    for (const id of ids)
      for (const n of signal(id))
        for (const h of ports.get(n) ?? []) {
          if (!t.has(h.stage)) t.set(h.stage, new Set());
          t.get(h.stage)?.add(h.port);
        }
    return t;
  };

  // the output jack's net, and what a switch joins it to (true bypass)
  const outReach = new Set([...outNets].filter((n) => !glob(n)));
  for (const c of components) {
    if (!SWITCHES.has(c.kind)) continue;
    const on = c.terminals
      .map((t) => netOf(c, t))
      .filter((n): n is number => n !== undefined && !glob(n) && !link(n));
    if (on.some((n) => outNets.has(n)))
      for (const n of on) if (!inNets.includes(n)) outReach.add(n);
  }
  // and on through the switches behind those (a pad between the last stage and the bypass)
  for (let grew = sections; grew; ) {
    grew = false;
    for (const [a, b] of switchPaths)
      for (const [from, to] of [
        [a, b],
        [b, a],
      ] as const)
        if (outReach.has(from) && !outReach.has(to) && !inReach.has(to)) {
          outReach.add(to);
          grew = true;
        }
  }

  // 3. each group's block
  const members = new Map<string, string[]>(merged.map((s) => [s.name, []]));
  const power: string[] = [...vref].sort();
  const coupled = new Set<string>();
  const filters: { id: string; rank: number }[] = [];
  const toInput: string[] = [];
  const toOutput: string[] = [];
  const inputNets = new Set([...inputIds].flatMap(signal).filter((n) => !ports.has(n)));
  const touches = (ids: readonly string[], on: ReadonlySet<number>): boolean =>
    ids.some((id) => signal(id).some((n) => on.has(n)));
  const passed: string[] = [];
  const isInput = (p: Port): boolean => INPUTS.includes(p) || p === "pin";
  for (const root of [...groups.keys()].sort()) {
    const ids = (groups.get(root) ?? []).sort();
    const t = touched(ids);
    if (t.size === 0) {
      // on no device, and still in the signal's way: next to the input's own parts, or on the output
      const [ahead, behind] = [touches(ids, inputNets), touches(ids, outReach)];
      if (!sections || (!ahead && !behind)) power.push(...ids);
      else if (merged.length === 0) passed.push(...ids);
      else (ahead ? toInput : toOutput).push(...ids);
      continue;
    }
    const sts = [...t.keys()].sort(before);
    const sources = sts.filter((s) => [...(t.get(s) ?? [])].some((p) => !INPUTS.includes(p)));
    const sinks = sts.filter((s) => [...(t.get(s) ?? [])].some(isInput));
    const alone = sts.length === 1 ? (sts[0] as Stage) : undefined;
    // a tone stack behind a stage that is not the last word: the next thing it meets is a switch, or a jack of another kind
    const stack =
      sections &&
      alone &&
      ids.length >= TONE_MIN &&
      [...(t.get(alone) ?? [])].every((p) => p === "out") &&
      ids.some((id) => byId.get(id)?.kind === "capacitor") &&
      !(alone === merged[merged.length - 1] && touches(ids, outReach));
    if (alone && stack) {
      const id = `filter${filters.length + 1}`;
      filters.push({ id, rank: alone.rank + 0.5 });
      members.set(id, ids);
    } else if (sts.length === 1) members.get((sts[0] as Stage).name)?.push(...ids);
    else if (sources.some((a) => sinks.some((b) => a.rank < b.rank)) && ids.length >= TONE_MIN) {
      const id = `filter${filters.length + 1}`;
      const ranks = sts.map((s) => s.rank);
      filters.push({ id, rank: (Math.min(...ranks) + Math.max(...ranks)) / 2 });
      members.set(id, ids);
    } else if (sinks.length > 0) {
      const target = sinks[sinks.length - 1] as Stage;
      members.get(target.name)?.push(...ids);
      if (sources.some((s) => s !== target)) for (const id of ids) coupled.add(id);
    } else members.get((sts[sts.length - 1] as Stage).name)?.push(...ids);
  }
  if (passed.length > 0) {
    // no device at all: the network is the pedal. With a capacitor it is a filter, else what sets the output
    if (passed.some((id) => byId.get(id)?.kind === "capacitor")) {
      filters.push({ id: "filter1", rank: 0 });
      members.set("filter1", passed.sort());
    } else toOutput.push(...passed);
  }

  // 3b. the sections either side of the stages
  const firstStage = merged[0];
  const lastStage = merged[merged.length - 1];
  if (sections && ordered && firstStage && lastStage) {
    const take = (st: Stage, ids: readonly string[], into: string[]) => {
      const gone = new Set(ids);
      members.set(
        st.name,
        (members.get(st.name) ?? []).filter((id) => !gone.has(id)),
      );
      into.push(...ids);
    };
    for (const ids of groups.values()) {
      const t = touched(ids);
      const only = t.size === 1 ? [...t.keys()][0] : undefined;
      if (!only) continue;
      const at = [...(t.get(only) ?? [])];
      if (
        only === firstStage &&
        at.every((p) => INPUTS.includes(p)) &&
        ids.some((id) => signal(id).some((n) => inputNets.has(n)))
      ) {
        take(only, ids, toInput);
        continue;
      }
      if (only !== lastStage || at.some(isInput)) continue;
      if (!ids.some((id) => signal(id).some((n) => outReach.has(n)))) continue;
      // what the stage's own current goes through (its load) stays with it: the output starts at the coupling capacitor, if there is one
      const direct = new Set(
        ids.flatMap(signal).filter((n) => ports.get(n)?.some((h) => h.stage === only)),
      );
      for (let grew = true; grew; ) {
        grew = false;
        for (const id of ids) {
          if (byId.get(id)?.kind === "capacitor") continue;
          const on = signal(id);
          if (!on.some((n) => direct.has(n))) continue;
          for (const n of on)
            if (!direct.has(n)) {
              direct.add(n);
              grew = true;
            }
        }
      }
      const coupledOut = ![...outReach].some((n) => direct.has(n));
      take(
        only,
        coupledOut ? ids.filter((id) => !signal(id).every((n) => direct.has(n))) : ids,
        toOutput,
      );
    }
  }

  // clippers: two diodes on the same two nets, whatever their direction
  const clip = new Set<string>();
  const diodes = passive.filter((c) => DIODES.has(c.kind));
  diodes.forEach((a, i) => {
    for (const b of diodes.slice(i + 1)) {
      const na = [...(allNets.get(a.id) ?? [])].sort((x, y) => x - y);
      const nb = [...(allNets.get(b.id) ?? [])].sort((x, y) => x - y);
      if (na.length === 2 && na[0] === nb[0] && na[1] === nb[1]) {
        clip.add(a.id);
        clip.add(b.id);
      }
    }
  });

  // the blocks, in signal order
  const blocks: RoleBlock[] = [];
  const listed: {
    id: string;
    kind: RoleBlock["kind"];
    rank: number;
    devices: string[];
    parts: string[];
  }[] = [];
  if (inputParts.length || toInput.length)
    listed.push({
      id: "input",
      kind: "input",
      rank: -1,
      devices: [],
      parts: [...inputIds, ...toInput].sort(),
    });
  for (const st of merged)
    listed.push({
      id: st.name,
      kind: "stage",
      rank: st.rank,
      devices: [...st.devices],
      parts: [...st.devices, ...(members.get(st.name) ?? [])],
    });
  for (const f of filters)
    listed.push({
      id: f.id,
      kind: "filter",
      rank: f.rank,
      devices: [],
      parts: members.get(f.id) ?? [],
    });
  listed.sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1));
  // numbered as the signal passes them
  if (sections)
    listed
      .filter((b) => b.kind === "filter")
      .forEach((b, i) => {
        b.id = `filter${i + 1}`;
      });
  if (toOutput.length)
    listed.push({
      id: "output",
      kind: "output",
      rank: Number.MAX_VALUE,
      devices: [],
      parts: toOutput.sort(),
    });
  if (power.length)
    listed.push({ id: "power", kind: "power", rank: Number.MAX_VALUE, devices: [], parts: power });
  listed.forEach((b, order) => {
    blocks.push({ id: b.id, kind: b.kind, devices: b.devices, parts: b.parts, order });
  });

  // roles
  const of = new Map<string, { role: PartRole; block: string | null }>();
  const stageNamed = new Map(merged.map((s) => [s.name, s]));
  const twoEnded = (c: Component): boolean => c.terminals.length === 2;
  const isCap = (c: Component): boolean => c.kind === "capacitor";
  for (const b of blocks)
    for (const id of b.parts) {
      if (of.has(id)) continue;
      const c = byId.get(id);
      if (!c) continue;
      let role: PartRole;
      const sup = onSupply(id);
      const gnd = onGround(id);
      if (b.devices.includes(id)) role = "device";
      else if (b.kind === "input" && !inputIds.has(id))
        role =
          c.kind === "resistor" && (sup || gnd)
            ? gnd && !signal(id).some((n) => ports.has(n))
              ? "pull-down"
              : "bias"
            : isCap(c) && !gnd
              ? "input-coupling"
              : "input-network";
      else if (b.kind === "input")
        role = isCap(c) && !gnd ? "input-coupling" : gnd && twoEnded(c) ? "pull-down" : "input";
      else if (vref.has(id)) role = "bias";
      else if (c.kind === "led" && !clip.has(id) && (sup || gnd || b.kind === "power"))
        role = "indicator";
      else if (b.kind === "power") {
        if (isCap(c) && sup && gnd) role = "supply-filter";
        else if (DIODES.has(c.kind) && (sup || gnd) && signal(id).length <= 1)
          role = "supply-protection";
        else role = "power";
      } else if (b.kind === "filter") role = "tone";
      else if (clip.has(id)) role = "clipping";
      else if (b.kind === "output") role = isCap(c) && !gnd ? "coupling" : "output";
      else if (coupled.has(id)) role = "coupling";
      else {
        const st = stageNamed.get(b.id);
        const r = (st && touched(groups.get(find(id)) ?? [id]).get(st)) ?? new Set<Port>();
        // what this part's own two ends stand on, where the group's answer is too wide
        const own = new Set<Port>();
        for (const n of signal(id))
          for (const h of ports.get(n) ?? []) if (h.stage === st) own.add(h.port);
        const ownIn = own.has("in") || own.has("inm") || own.has("inp");
        if (own.has("out") && ownIn) role = "feedback";
        else if (twoEnded(c) && own.has("out") && sup && own.size === 1) role = "collector-load";
        else if (twoEnded(c) && own.has("shunt") && own.size === 1 && (gnd || sup))
          role = isCap(c) ? "emitter-bypass" : "emitter";
        else if (twoEnded(c) && ownIn && own.size === 1 && (gnd || sup) && c.kind === "resistor")
          role = "bias";
        else if (signal(id).some((n) => outNets.has(n))) role = "output";
        else if (r.has("out") && (r.has("inm") || r.has("in"))) role = "feedback";
        // from the emitter back to the base: the pair's bias, fed back
        else if (sections && r.has("in") && r.has("shunt")) role = "bias";
        else if (r.has("inm")) role = "gain";
        else if ((r.has("inp") || r.has("in")) && !r.has("out")) role = "input-network";
        else if (r.has("shunt")) role = "emitter";
        else if (r.has("out")) role = "load";
        else role = "stage";
      }
      of.set(id, { role, block: b.id });
    }
  // a lamp's own resistor: nothing but lamps, resistors and switches on the net between them
  if (sections)
    for (const c of passive) {
      if (c.kind !== "resistor" || !twoEnded(c)) continue;
      const lit = signal(c.id).some((n) => {
        const on = components.filter((x) => x !== c && x.terminals.some((t) => netOf(x, t) === n));
        return (
          on.some((x) => of.get(x.id)?.role === "indicator") &&
          on.every((x) => of.get(x.id)?.role === "indicator" || SWITCHES.has(x.kind))
        );
      });
      const was = of.get(c.id);
      if (lit && was) of.set(c.id, { ...was, role: "indicator" });
    }
  for (const c of components)
    if (SWITCHES.has(c.kind) && c.terminals.length >= 2)
      of.set(c.id, { role: "switch", block: null });
  return { blocks, of, ordered };
}

/**
 * A block's colour, by its place in the signal's order: hues a golden angle apart so neighbours differ, from orange on. Power is
 * the drawing's own ink. Computed, never a literal: the theme's two colours stay the only ones written down.
 */
export function blockHue(order: number): number {
  return Math.round((14 + order * 137.508) % 360);
}

/** One lightness for every hue, dark enough for a thin line and small text on the light sheet. The supply is grey. */
export function blockColour(block: Pick<RoleBlock, "order" | "kind">): string {
  if (block.kind === "power") return "oklch(0.55 0 0)";
  return `oklch(0.57 0.2 ${blockHue(block.order)})`;
}
