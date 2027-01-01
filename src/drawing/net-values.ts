// Copied from the website's schematic editor by scripts/sync-drawing.ts. Do not edit here.
import {
  type CircuitDocument,
  type Component,
  type Point,
  parseInterchangeYamlWithTopology,
  parseQuantity,
} from "@vessel-dsp/core";

/** Volts at each net, keyed by the net id the circuit file gives it. Ground is 0. */
export type NetVoltages = ReadonlyMap<number, number>;

/**
 * What the host passes the schematic: the volts at rest and the text they were solved from, and,
 * while the pedal plays, the volts at the end of each of its last blocks (oldest first), to average
 * for the bias and to take the swing of for the signal.
 */
export type CircuitValues = {
  voltages: NetVoltages;
  netlist: string;
  frames?: readonly NetVoltages[];
};

/** The bias at rest, or the snapshots taken while the pedal plays. */
export type Samples = NetVoltages | readonly NetVoltages[];

/** Which net a pin is on, keyed `component:terminal`. */
export type PinNets = ReadonlyMap<string, number>;

/** One net's voltage, set at one of the net's own terminals: its mean and, while playing, how far it swings either side. */
export type NetLabel = { net: number; at: Point; volts: number; swing: number; text: string };

/**
 * What a two-terminal part carries: the volts from its first terminal to its second and the amps
 * through it if known (their means), and how far each swings either side while the pedal plays.
 */
export type PartReading = {
  across: number | null;
  amps: number | null;
  acrossSwing: number;
  ampsSwing: number;
  text: string;
};

const TINY = 1e-6;

/** A swing under this is the solver's rounding, not a signal: nothing is said of it. */
const SWING_MIN = 1e-3;

/** The part of a swing that an average of snapshots cannot tell from zero. */
const UNRESOLVED = 0.15;

const framesOf = (samples: Samples): readonly NetVoltages[] =>
  samples instanceof Map ? [samples] : (samples as readonly NetVoltages[]);

/** The mean of a quantity over the snapshots, and how far it swings either side of it. */
function meanAndSwing(
  frames: readonly NetVoltages[],
  read: (frame: NetVoltages) => number | undefined,
): { mean: number; swing: number } | null {
  let sum = 0;
  let count = 0;
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const frame of frames) {
    const value = read(frame);
    if (value === undefined || !Number.isFinite(value)) continue;
    sum += value;
    count++;
    if (value < low) low = value;
    if (value > high) high = value;
  }
  if (count === 0) return null;
  const swing = (high - low) / 2;
  const mean = sum / count;
  // A few snapshots of a signal do not pin its average down: a swing of 300 mV about nothing reads
  // as a bias of some tens of millivolts that changes at each look. Under this part of the swing the
  // average is no measurement, and is taken as none.
  return { mean: swing >= SWING_MIN && Math.abs(mean) < swing * UNRESOLVED ? 0 : mean, swing };
}

/** One net's mean voltage and how far it swings either side of it, over the samples; null when no sample has the net. */
export function netStats(samples: Samples, net: number): { mean: number; swing: number } | null {
  return meanAndSwing(framesOf(samples), (f) => f.get(net));
}

const withSwing = (text: string, swing: number, format: (v: number) => string, shown: boolean) =>
  shown ? `${text} ±${format(swing)}` : text;

/** A digit count that keeps three significant figures: 9.00, 12.3, 652. */
function sig3(value: number): string {
  const abs = Math.abs(value);
  return abs >= 100 ? value.toFixed(0) : abs >= 10 ? value.toFixed(1) : value.toFixed(2);
}

export function formatVolts(volts: number): string {
  const abs = Math.abs(volts);
  if (abs < TINY) return "0 V";
  if (abs < 1) return `${sig3(volts * 1000)} mV`;
  return `${volts.toFixed(2)} V`;
}

export function formatAmps(amps: number): string {
  const abs = Math.abs(amps);
  if (abs < 1e-12) return "0 A";
  if (abs >= 1) return `${amps.toFixed(2)} A`;
  if (abs >= 1e-3) return `${sig3(amps * 1e3)} mA`;
  if (abs >= 1e-6) return `${sig3(amps * 1e6)} µA`;
  return `${sig3(amps * 1e9)} nA`;
}

/**
 * The net each pin is on, as the circuit file declares them: the ids the compiler solves under, so a
 * voltage keyed by a net id belongs to the pins this gives. Null when the text does not read, or
 * when the file does not declare its nets (the nets would then be worked out from where wires
 * touch, and a label on a guess is worse than none).
 */
export function netsOf(text: string): PinNets | null {
  try {
    const parsed = parseInterchangeYamlWithTopology(text);
    if (parsed.connectivitySource !== "declared") return null;
    return parsed.connectivity.pinToNode;
  } catch {
    return null;
  }
}

const pin = (component: Component, terminal: string) => `${component.id}:${terminal}`;

/**
 * One label per net but ground that has a voltage, set on the net's topmost then leftmost terminal
 * (ties by the pin's name), so the same circuit gets the same labels whatever order its parts are
 * listed in and a redraw does not shuffle them. A net with a single pin on it (an op-amp's supply
 * pin the file leaves unwired) joins nothing, and the solver's 0 V there is no reading: it gets none.
 */
export function netLabels(document: CircuitDocument, nets: PinNets, samples: Samples): NetLabel[] {
  const frames = framesOf(samples);
  const best = new Map<number, { at: Point; key: string }>();
  const pins = new Map<number, number>();
  for (const component of document.components) {
    for (const terminal of component.terminals) {
      const key = pin(component, terminal.name);
      const net = nets.get(key);
      if (net === undefined || net === 0 || !frames.some((f) => f.has(net))) continue;
      pins.set(net, (pins.get(net) ?? 0) + 1);
      const here = terminal.position;
      const held = best.get(net);
      if (
        !held ||
        here.y < held.at.y ||
        (here.y === held.at.y && (here.x < held.at.x || (here.x === held.at.x && key < held.key)))
      ) {
        best.set(net, { at: here, key });
      }
    }
  }
  return [...best.entries()]
    .filter(([net]) => (pins.get(net) ?? 0) > 1)
    .sort(([a], [b]) => a - b)
    .map(([net, { at }]) => {
      const stats = meanAndSwing(frames, (f) => f.get(net)) ?? { mean: Number.NaN, swing: 0 };
      return {
        net,
        at,
        volts: stats.mean,
        swing: stats.swing,
        text: withSwing(
          formatVolts(stats.mean),
          stats.swing,
          formatVolts,
          stats.swing >= SWING_MIN,
        ),
      };
    });
}

/** A part's resistance in ohms, from the `Resistance` property however the file wrote it. */
function ohmsOf(component: Component): number | null {
  const value = component.properties?.Resistance;
  if (typeof value === "number") return value > 0 ? value : null;
  const parsed =
    typeof value === "string"
      ? parseQuantity(value)
      : value && typeof value === "object" && "value" in value
        ? (value as { value: unknown })
        : null;
  const ohms = parsed && typeof parsed.value === "number" ? parsed.value : null;
  return ohms !== null && Number.isFinite(ohms) && ohms > 0 ? ohms : null;
}

/**
 * What each two-terminal part is carrying at the bias: the volts across it and, for a resistor,
 * the amps through it by Ohm's law (a capacitor passes none at DC and the rest need the solver's
 * device currents, so those say the volts only). A part is left out when one of its nets has no
 * voltage; one with another number of terminals is left out as well, since "across" means nothing
 * for it.
 */
export function partReadings(
  document: CircuitDocument,
  nets: PinNets,
  samples: Samples,
): Map<string, PartReading> {
  const frames = framesOf(samples);
  const readings = new Map<string, PartReading>();
  for (const component of document.components) {
    if (component.terminals.length !== 2) continue;
    if (component.kind === "jack" || component.kind === "ground" || component.kind === "rail") {
      continue;
    }
    const [first, second] = component.terminals;
    if (!first || !second) continue;
    const a = nets.get(pin(component, first.name));
    const b = nets.get(pin(component, second.name));
    if (a === undefined || b === undefined) continue;
    const across = meanAndSwing(frames, (f) => {
      const va = f.get(a);
      const vb = f.get(b);
      return va === undefined || vb === undefined ? undefined : va - vb;
    });
    if (!across) continue;
    const ohms = component.kind === "resistor" ? ohmsOf(component) : null;
    const amps = ohms === null ? null : across.mean / ohms;
    const ampsSwing = ohms === null ? 0 : across.swing / ohms;
    // The current swings when the volts across the part do; the volts decide, as the amps are theirs by R.
    const moving = across.swing >= SWING_MIN;
    const volts = withSwing(
      `${formatVolts(across.mean)} across`,
      across.swing,
      formatVolts,
      moving,
    );
    const text =
      amps === null
        ? volts
        : `${volts}, ${withSwing(formatAmps(amps), ampsSwing, formatAmps, moving)}`;
    readings.set(component.id, {
      across: across.mean,
      amps,
      acrossSwing: across.swing,
      ampsSwing,
      text,
    });
  }
  return readings;
}
