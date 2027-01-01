// Copied from the website's schematic editor by scripts/sync-drawing.ts. Do not edit here.
import {
  type CircuitDocument,
  type Component,
  type DeviceInterfaceControl,
  type PropertyValue,
  propertyStringValue,
} from "@vessel-dsp/core";
import { dipWayControlId, isDipSwitchComponent } from "./dip-switch.js";

/**
 * A part's id: the one name the schematic, the netlist and everything that points at a part (the panel, the power rails, the
 * warnings) call it by, `VR1` or `RBIAS_TOP`. Letters, digits, `_` and `-`: a space or a colon would break the YAML it is written
 * into, and a dot is the `<id>.<pin>` form the netlist addresses a pin by.
 */
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export type IdProblem = "empty" | "characters" | "taken";

/**
 * What is wrong with `candidate` as the id of the part `componentId`, or null when it will do. The comparison with the other ids
 * ignores case, because the compiler looks a part up by its lowercase id as well.
 */
export function idProblem(
  document: CircuitDocument,
  componentId: string,
  candidate: string,
): IdProblem | null {
  const wanted = candidate.trim();
  if (wanted === "") return "empty";
  if (!ID_PATTERN.test(wanted)) return "characters";
  const lower = wanted.toLowerCase();
  const clash = document.components.some(
    (component) => component.id !== componentId && component.id.toLowerCase() === lower,
  );
  return clash ? "taken" : null;
}

/** The first `<prefix><number>` no part uses, counting from 1: `VR1`, then `VR2` ... */
export function nextDesignator(document: CircuitDocument, prefix: string): string {
  const used = new Set(document.components.map((component) => component.id.toLowerCase()));
  for (let number = 1; ; number++) {
    const id = `${prefix}${number}`;
    if (!used.has(id.toLowerCase())) return id;
  }
}

/**
 * The property names the compiler reads to find which declared control a part drives, in the order it tries them
 * (`controlReferenceKeys` in the compiler's netlist.js). A value binds only when it is exactly a declared control's id, label or
 * `audioBinding.controlName`.
 */
const REFERENCE_KEYS = [
  "InterfaceControlId",
  "interfaceControlId",
  "controlId",
  "ControlId",
  "control_id",
  "Control_Id",
  "Control",
  "control",
  "ControlledBy",
  "controlledBy",
  "Gang",
  "gang",
  "ControlName",
  "controlName",
  "ControlRole",
  "controlRole",
  "PhysicalControl",
  "physicalControl",
  "PanelLabel",
  "panelLabel",
  "Name",
  "name",
  "Label",
  "label",
] as const;

/** The kinds a declared control cannot be a knob or a switch of: the compiler leaves them out of the names it matches. */
const NOT_A_USER_CONTROL = new Set(["footswitch", "led", "display", "jack"]);

/** Strips a multi-pole suffix (`S1A` -> `S1`, `SW_B` -> `SW`), as the compiler does so the poles of one switch bind to it. */
function stripPoleSuffix(id: string): string {
  const underscore = /^(.+?)_[A-Za-z0-9]$/.exec(id);
  if (underscore?.[1]) return underscore[1];
  const letter = /^([A-Za-z]+\d+)[A-Za-z]$/.exec(id);
  if (letter?.[1]) return letter[1];
  return id;
}

function isUserControl(control: DeviceInterfaceControl): boolean {
  const role = typeof control.role === "string" ? control.role.toLowerCase() : "";
  if (role === "bypass" || role === "footswitch") return false;
  return !NOT_A_USER_CONTROL.has(String(control.kind).toLowerCase());
}

/** Every name the document gives a declared control, mapped to the control's id (the compiler's `declaredControlNames`). */
function declaredNames(document: CircuitDocument): Map<string, string> {
  const names = new Map<string, string>();
  const claim = (name: string, id: string) => {
    for (const key of [name, name.toLowerCase()]) if (!names.has(key)) names.set(key, id);
  };
  for (const control of document.deviceInterface?.controls ?? []) {
    if (!isUserControl(control)) continue;
    claim(control.id, control.id);
    if (control.label?.trim()) claim(control.label.trim(), control.id);
    const alias = control.audioBinding?.controlName;
    if (typeof alias === "string" && alias.trim()) claim(alias.trim(), control.id);
  }
  return names;
}

/**
 * The declared control a part drives, by the compiler's own rules (a property that is a declared id or label, else the part's id,
 * else its id without a pole suffix), or null when it drives none: a trimmer nothing declares gets a control of the compiler's own,
 * named for it, and that is not one a file can keep.
 */
export function boundControlId(
  document: CircuitDocument,
  component: Pick<Component, "id" | "properties">,
  names: Map<string, string> = declaredNames(document),
): string | null {
  for (const key of REFERENCE_KEYS) {
    const value = propertyStringValue(component.properties[key])?.trim();
    if (!value) continue;
    const bound = names.get(value) ?? names.get(value.toLowerCase());
    if (bound !== undefined) return bound;
  }
  const id = component.id;
  const base = stripPoleSuffix(id);
  for (const candidate of base === id ? [id] : [id, base]) {
    const bound = names.get(candidate) ?? names.get(candidate.toLowerCase());
    if (bound !== undefined) return bound;
  }
  return null;
}

/** The keys that hold a part's id, in any block of the file: `componentId`, `railComponentId`, `sourceComponentIds` ... */
const PART_REFERENCE = /^(?:componentId|[A-Za-z]+ComponentIds?)$/;

/**
 * `value` with every string under a key `matches` that equals `from` changed to `to` (a string, or the strings of a list under that
 * key), and the very same object for every part of it that holds none, so what did not change keeps its identity.
 */
function rewriteKeyed<T>(value: T, matches: RegExp, from: string, to: string, key?: string): T {
  if (typeof value === "string") {
    return (key !== undefined && matches.test(key) && value === from ? to : value) as T;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const rewritten = rewriteKeyed(item, matches, from, to, key);
      if (rewritten !== item) changed = true;
      return rewritten;
    });
    return (changed ? next : value) as T;
  }
  if (value && typeof value === "object") {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [name, item] of Object.entries(value)) {
      const rewritten = rewriteKeyed(item, matches, from, to, name);
      if (rewritten !== item) changed = true;
      next[name] = rewritten;
    }
    return (changed ? next : value) as T;
  }
  return value;
}

/** The document's blocks that point at parts, as opposed to the parts themselves and the wires between them. */
const NOT_BLOCKS = new Set(["components", "wires"]);

function rewriteBlocks(
  document: CircuitDocument,
  matches: RegExp,
  from: string,
  to: string,
): CircuitDocument {
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(document)) {
    const rewritten = NOT_BLOCKS.has(key) ? value : rewriteKeyed(value, matches, from, to, key);
    if (rewritten !== value) changed = true;
    next[key] = rewritten;
  }
  return (changed ? next : document) as unknown as CircuitDocument;
}

const CONTROL_REFERENCE = /^controlId$/;

/**
 * The document with the controls of DIP switch `from`'s ways (`SW1.way1` ...) named for `to` (`SW2.way1` ...): their ids, their
 * labels where the label said the same (`SW1-1`), and every `controlId` that points at them (the groups' lists). A way's control is
 * named for the way's address, which is where the compiler looks for it, so it follows the part the way a knob's does.
 * A control the new name already has is left alone.
 */
function renameDipWayControls(
  document: CircuitDocument,
  from: string,
  to: string,
): CircuitDocument {
  const wayOf = (id: string) => new RegExp(`^${escapeRegExp(from)}\\.way(\\d+)$`).exec(id)?.[1];
  const taken = new Set((document.deviceInterface?.controls ?? []).map((control) => control.id));
  let next = document;
  for (const control of document.deviceInterface?.controls ?? []) {
    const way = wayOf(control.id);
    const renamed = way === undefined ? null : dipWayControlId(to, Number(way));
    if (way === undefined || renamed === null || taken.has(renamed)) continue;
    next = rewriteBlocks(next, CONTROL_REFERENCE, control.id, renamed);
    if (next.deviceInterface) {
      next = {
        ...next,
        deviceInterface: {
          ...next.deviceInterface,
          controls: next.deviceInterface.controls.map((candidate) =>
            candidate.id === control.id
              ? {
                  ...candidate,
                  id: renamed,
                  label: candidate.label === `${from}-${way}` ? `${to}-${way}` : candidate.label,
                }
              : candidate,
          ),
        },
      };
    }
  }
  return next;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The document with the part `oldId` called `newId`, or null when that is not allowed (`idProblem`) or changes nothing.
 *
 * What follows the id: the part's own `name` and a `Name` that said the same, everything that points at the part by id (the panel's
 * bindings, the power rails, the bill of materials, the warnings: any `componentId` or `...ComponentId(s)` key), and, when the part
 * drives a control that is named for it (a control whose id is the part's old id, which is what a knob is given when it is added),
 * that control too: its id and its label when the label said the same, its place in a group, the panel's reference to it, and the
 * `ControlId` of every part that names it. A control with a name of its own (`Drive` on `RV1`) is never renamed: it is what the
 * player, a saved setting and the panel know the knob by.
 *
 * Whatever else the compiler would bind differently once the ids differ (a knob that found its control by its part's id) is pinned
 * by a `ControlId` that says which control it drives, so renaming a part never cuts a knob from its control.
 */
export function renameComponentId(
  document: CircuitDocument,
  oldId: string,
  newId: string,
): CircuitDocument | null {
  const to = newId.trim();
  const part = document.components.find((component) => component.id === oldId);
  if (!part || to === oldId || idProblem(document, oldId, to) !== null) return null;

  const names = declaredNames(document);
  const before = new Map(
    document.components.map((component) => [
      component.id,
      boundControlId(document, component, names),
    ]),
  );
  const driven = before.get(oldId) ?? null;
  const controlIds = new Set(
    (document.deviceInterface?.controls ?? []).flatMap((control) => [
      control.id,
      control.id.toLowerCase(),
    ]),
  );
  const takenAsId = (id: string) =>
    document.components.some((component) => component.id.toLowerCase() === id.toLowerCase());
  const followingControl =
    driven === oldId && !controlIds.has(to) && !controlIds.has(to.toLowerCase()) && !takenAsId(to)
      ? oldId
      : null;

  let next: CircuitDocument = rewriteBlocks(document, PART_REFERENCE, oldId, to);
  if (followingControl !== null) {
    next = rewriteBlocks(next, CONTROL_REFERENCE, oldId, to);
    if (next.deviceInterface) {
      next = {
        ...next,
        deviceInterface: {
          ...next.deviceInterface,
          controls: next.deviceInterface.controls.map((control) =>
            control.id === oldId
              ? { ...control, id: to, label: control.label === oldId ? to : control.label }
              : control,
          ),
        },
      };
    }
  }

  if (isDipSwitchComponent(part)) next = renameDipWayControls(next, oldId, to);

  const soloGroup =
    propertyStringValue(part.properties.Group) === oldId &&
    document.components.every(
      (component) =>
        component.id === oldId || propertyStringValue(component.properties.Group) !== oldId,
    );
  const nextNames = declaredNames(next);
  const renamed = next.components.map((component): Component => {
    const own = component.id === oldId;
    const properties: Record<string, PropertyValue> = { ...component.properties };
    if (followingControl !== null && propertyStringValue(properties.ControlId) === oldId) {
      properties.ControlId = to;
    }
    if (own) {
      if (propertyStringValue(properties.Name)?.trim() === oldId) properties.Name = to;
      if (soloGroup) properties.Group = to;
    }
    const changed = Object.keys(properties).some(
      (key) => properties[key] !== component.properties[key],
    );
    if (!own && !changed) return component;
    return {
      ...component,
      id: own ? to : component.id,
      name: own && component.name.trim() === oldId ? to : component.name,
      properties,
    };
  });
  next = { ...next, components: renamed };

  // Pin what the new ids would bind differently: the part says which control it drives.
  const pinned = next.components.map((component): Component => {
    const was = before.get(component.id === to ? oldId : component.id) ?? null;
    if (was === null) return component;
    const expected = followingControl !== null && was === oldId ? to : was;
    if (boundControlId(next, component, nextNames) === expected) return component;
    return { ...component, properties: { ...component.properties, ControlId: expected } };
  });
  return { ...next, components: pinned };
}
