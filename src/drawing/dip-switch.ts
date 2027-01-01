// Copied from the website's schematic editor by scripts/sync-drawing.ts. Do not edit here.
import type {
  CircuitDocument,
  Component,
  ComponentDevice,
  Point,
  Terminal,
} from "@vessel-dsp/core";
import { propertyNumericValue, propertyStringValue } from "@vessel-dsp/core";

/**
 * A DIP switch on the schematic (1 to 12 ways), phase 3 of the DIP-switch work. The model is core's (`core/docs/dip-switch.md`): one
 * `switch` component, `SwitchKind: dip`, `Ways: N`, the pins `1` to `2N` and N declared devices, way k joining pin k and pin 2N+1-k.
 * This file is the sheet's side of it: where the pins stand, whether a part's pins stand that way, and the part a new one is.
 *
 * **The symbol** is one box with N SPST rows stacked in it. Pins 1 to N run down the left edge and pins 2N to N+1 down the right, so
 * pin k and pin 2N+1-k are level, and the row between them is way k. (The package puts them across from each other; the sheet
 * draws the row straight.) The document keeps the pins' own places, as for every part, and the chart draws on them: a part whose
 * pins do not stand this way is a plain labelled box, not a symbol laid over pins it does not fit.
 *
 * The website reads core from npm, which has no `dipSwitchDevices` until the next release, so the few facts it needs of core's
 * model are written out here and kept equal to `core/packages/core/src/model/dip-switch.ts` by `tests/dip-switch-schematic.test.ts`.
 */

export const DIP_MAX_WAYS = 12;
/** The ways a new DIP switch has: the usual size. A person changes it in the Inspector. */
export const DIP_DEFAULT_WAYS = 4;
/** Document pixels between two rows: half a symbol unit, so every pin is on the grid the sheet snaps to. */
export const DIP_ROW_PITCH = 20;
/** Document pixels from the left pins to the right pins: two units. */
export const DIP_WIDTH = 80;
/** The least a row may be apart from the next for the symbol to be drawn on a part's own pins. */
const MIN_ROW_PITCH = 12;
/** The least width between the two columns of pins: room for a contact at each end and a blade between them. */
const MIN_WIDTH = 48;

/** Whether a `SwitchKind` value names a DIP switch: `dip` or `dipswitch`, ignoring case, spaces, hyphens and underscores. */
export function isDipSwitchKindValue(value: string | null): boolean {
  if (value === null) return false;
  const folded = value.replace(/[\s_-]+/g, "").toLowerCase();
  return folded === "dip" || folded === "dipswitch";
}

/** Whether a part states, by its `SwitchKind`, that it is a DIP switch. */
export function isDipSwitchComponent(component: Pick<Component, "kind" | "properties">): boolean {
  return (
    component.kind === "switch" &&
    isDipSwitchKindValue(propertyStringValue(component.properties.SwitchKind))
  );
}

/**
 * The property that says which ways rest closed: the way numbers, comma separated (`ClosedWays: "2,3"`), core's
 * `DIP_SWITCH_CLOSED_KEY`. Absent means every way rests open. It is the part's own, not a control's `defaultPosition`: the website
 * reads core from npm, whose interchange parse drops that field on every save.
 */
export const DIP_CLOSED_KEY = "ClosedWays";

/** The id of the control that drives way `way` (1-based): the way's address, `SW1.way2`, which is where the compiler looks. */
export function dipWayControlId(componentId: string, way: number): string {
  return `${componentId}.way${way}`;
}

/** The ways of a DIP switch part, from its pins (two to a way) when they are 2N pins named so, else from `Ways`; null when neither is. */
export function dipWaysOf(component: Pick<Component, "terminals" | "properties">): number | null {
  const stated = propertyNumericValue(component.properties.Ways);
  if (stated !== undefined && Number.isInteger(stated) && stated >= 1 && stated <= DIP_MAX_WAYS) {
    return stated;
  }
  const fromPins = component.terminals.length / 2;
  return Number.isInteger(fromPins) && fromPins >= 1 && fromPins <= DIP_MAX_WAYS ? fromPins : null;
}

/** The ways the part says rest closed, as core reads `ClosedWays`: whole numbers from 1 to `ways`; anything else is left out. */
export function dipClosedWays(
  component: Pick<Component, "properties">,
  ways: number,
): ReadonlySet<number> {
  const raw = propertyStringValue(component.properties[DIP_CLOSED_KEY]);
  const closed = new Set<number>();
  for (const entry of (raw ?? "").split(/[,;\s]+/)) {
    const way = /^\d+$/.test(entry) ? Number(entry) : Number.NaN;
    if (Number.isInteger(way) && way >= 1 && way <= ways) closed.add(way);
  }
  return closed;
}

/** The properties with `ClosedWays` set to `closed` (sorted, comma separated), or without it when no way rests closed. */
function withClosedWays(
  properties: Component["properties"],
  closed: ReadonlySet<number>,
): Component["properties"] {
  const { [DIP_CLOSED_KEY]: _old, ...rest } = properties as Record<string, unknown>;
  const list = [...closed].sort((a, b) => a - b).join(",");
  return (list === "" ? rest : { ...rest, [DIP_CLOSED_KEY]: list }) as Component["properties"];
}

/** The part with way `way` resting closed (`true`) or open. Not a DIP switch, or not a way of it: the part as it is. */
export function withDipWayClosed(component: Component, way: number, closed: boolean): Component {
  const ways = isDipSwitchComponent(component) ? dipWaysOf(component) : null;
  if (ways === null || !Number.isInteger(way) || way < 1 || way > ways) return component;
  const rest = new Set(dipClosedWays(component, ways));
  if (closed) rest.add(way);
  else rest.delete(way);
  return { ...component, properties: withClosedWays(component.properties, rest) };
}

/** The two pins of way `way` (1-based) of an N-way switch: pin k and pin 2N+1-k. */
export function dipWayPins(ways: number, way: number): readonly [string, string] {
  return [String(way), String(2 * ways + 1 - way)];
}

/** The `devices` list of an N-way switch: N two-terminal switches, `way1` to `wayN` (core's `dipSwitchDevices`). */
export function dipSwitchDevices(ways: number): readonly ComponentDevice[] {
  return Array.from({ length: ways }, (_, index) => ({
    id: `way${index + 1}`,
    kind: "switch" as const,
    terminals: [...dipWayPins(ways, index + 1)],
  }));
}

/**
 * The pins of an N-way switch whose box is centred on `centre`: pins 1 to N down the left edge, and pin 2N+1-k on the right edge
 * level with pin k. Named `1` to `2N`, as the board and core name them.
 */
export function dipSwitchTerminals(ways: number, centre: Point): Terminal[] {
  const top = centre.y - ((ways - 1) * DIP_ROW_PITCH) / 2;
  const left = centre.x - DIP_WIDTH / 2;
  const right = centre.x + DIP_WIDTH / 2;
  const pins: Terminal[] = [];
  for (let way = 1; way <= ways; way += 1) {
    pins.push({ name: String(way), position: { x: left, y: top + (way - 1) * DIP_ROW_PITCH } });
  }
  for (let way = ways; way >= 1; way -= 1) {
    pins.push({
      name: String(2 * ways + 1 - way),
      position: { x: right, y: top + (way - 1) * DIP_ROW_PITCH },
    });
  }
  // Pins 1 to 2N in order, as every consumer reads them.
  return pins.sort((a, b) => Number(a.name) - Number(b.name));
}

/** Where a DIP switch's pins stand: its two columns and the height of each row. */
export type DipLayout = {
  readonly ways: number;
  /** x of pins 1 to N. */
  readonly left: number;
  /** x of pins 2N to N+1. */
  readonly right: number;
  /** y of each row, way 1 first: the y of pin k and of pin 2N+1-k. Increasing. */
  readonly rows: readonly number[];
};

/**
 * The layout of a DIP switch's pins, or null when they do not stand as the symbol has them: 2N pins named 1 to 2N (N from 1 to 12),
 * pins 1 to N in one column and the others in a column to its right (at least `MIN_WIDTH` apart), pin 2N+1-k level with pin k, and
 * the rows going down in order, at least `MIN_ROW_PITCH` apart. Not asked of them: that the rows are evenly spaced.
 */
export function dipSwitchLayout(component: Pick<Component, "terminals">): DipLayout | null {
  const count = component.terminals.length;
  const ways = count / 2;
  if (!Number.isInteger(ways) || ways < 1 || ways > DIP_MAX_WAYS) return null;
  const byName = new Map(component.terminals.map((terminal) => [terminal.name, terminal.position]));
  if (byName.size !== count) return null;
  const first = byName.get("1");
  const opposite = byName.get(String(2 * ways));
  if (!first || !opposite) return null;
  const left = first.x;
  const right = opposite.x;
  if (right - left < MIN_WIDTH) return null;
  const rows: number[] = [];
  for (let way = 1; way <= ways; way += 1) {
    const [near, far] = dipWayPins(ways, way);
    const a = byName.get(near);
    const b = byName.get(far);
    if (!a || !b || a.y !== b.y || a.x !== left || b.x !== right) return null;
    const above = rows[way - 2];
    if (above !== undefined && a.y - above < MIN_ROW_PITCH) return null;
    rows.push(a.y);
  }
  return { ways, left, right, rows };
}

/**
 * The part with its pins, its declared ways and its `Ways` made those of an N-way switch. A new part is centred on its origin; one
 * that has pins keeps its top-left pin where it is (1 to 12 ways is a different height, and the part should grow down and not
 * jump), so wires already on the left pins and the first rows stay joined. Wires are the document's, not the part's: a wire on a
 * row that is gone stays where it was, joined to nothing.
 */
export function withDipSwitchWays(component: Component, ways: number): Component {
  const own = dipSwitchLayout(component);
  const centre: Point = own
    ? {
        x: own.left + DIP_WIDTH / 2,
        y: (own.rows[0] as number) + ((ways - 1) * DIP_ROW_PITCH) / 2,
      }
    : component.origin;
  const {
    Options: _options,
    Position: _position,
    ...rest
  } = component.properties as Record<string, unknown>;
  // A way that is gone takes its rest state with it: core refuses a `ClosedWays` that names a way there is not.
  const closed = new Set([...dipClosedWays(component, DIP_MAX_WAYS)].filter((way) => way <= ways));
  return {
    ...component,
    origin: centre,
    sourceTypeName: "Circuit.Switch",
    terminals: dipSwitchTerminals(ways, centre),
    devices: dipSwitchDevices(ways),
    properties: withClosedWays(
      {
        ...(rest as Component["properties"]),
        SwitchKind: "dip",
        Ways: ways,
      },
      closed,
    ),
  };
}

/**
 * The document with DIP switch `id` made `ways` ways (`withDipSwitchWays`), or null when `id` is not a DIP switch or `ways` is not a
 * whole number from 1 to 12: what editing the part's `Ways` in the Inspector does, since `Ways` is its pins as well as a number.
 */
export function withDipSwitchWaysIn(
  document: CircuitDocument,
  id: string,
  ways: number,
): CircuitDocument | null {
  if (!Number.isInteger(ways) || ways < 1 || ways > DIP_MAX_WAYS) return null;
  const part = document.components.find((component) => component.id === id);
  if (!part || !isDipSwitchComponent(part)) return null;
  return {
    ...document,
    components: document.components.map((component) =>
      component.id === id ? withDipSwitchWays(component, ways) : component,
    ),
  };
}

/** The document with way `way` of the DIP switch `id` resting closed or open (`withDipWayClosed`); the document as it is for anything else. */
export function withDipWayClosedIn(
  document: CircuitDocument,
  id: string,
  way: number,
  closed: boolean,
): CircuitDocument {
  return {
    ...document,
    components: document.components.map((component) =>
      component.id === id ? withDipWayClosed(component, way, closed) : component,
    ),
  };
}
