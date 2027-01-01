// Copied from the website's schematic editor by scripts/sync-drawing.ts. Do not edit here.
import {
  type CircuitDocument,
  type Component,
  type ControlGroup,
  type ControlGroupMember,
  type DeviceInterfaceControl,
  propertyStringValue,
} from "@vessel-dsp/core";
import { dipClosedWays, dipWayControlId, dipWaysOf, isDipSwitchComponent } from "./dip-switch.js";
import { boundControlId } from "./identity.js";

/** The role of a group the player does not show: its controls play at the values the circuit gives them and have no knob. */
export const HIDDEN_ROLE = "hidden";

/** The group a new knob or switch is put in: one panel of controls, made when the first is added. */
export const CONTROLS_GROUP = { id: "controls", name: "Controls", role: "panel" } as const;

/** The group a new trimmer is put in: set once inside the box, so it is not shown. A person can show it from the Inspector. */
export const TRIMMERS_GROUP = { id: "trimmers", name: "Trimmers", role: HIDDEN_ROLE } as const;

/** The group the ways of a DIP switch are put in: set once inside the box, so they are not shown. A person can show them from the Inspector. */
export const DIP_GROUP = { id: "dip-switches", name: "DIP switches", role: HIDDEN_ROLE } as const;

/** Whether the group is one the player leaves out. Any other role (`panel`, or a file's own: `source-panel`, `gain`) is shown. */
export const isGroupHidden = (group: Pick<ControlGroup, "role">): boolean =>
  group.role.trim().toLowerCase() === HIDDEN_ROLE;

/** A trimmer: a preset set inside the box. Core draws it as a potentiometer and records the difference in `sourceTypeName`. */
export const isTrimmer = (component: Pick<Component, "kind" | "sourceTypeName">): boolean =>
  component.kind === "potentiometer" && component.sourceTypeName === "Circuit.Trimmer";

/** The parts that have a panel control to name, put in a group and show or hide: a knob, a trimmer, a rheostat. */
export const isPot = (component: Pick<Component, "kind">): boolean =>
  component.kind === "potentiometer" || component.kind === "variable-resistor";

/** A switch part: a toggle or a footswitch. Its panel control is named, grouped, ordered and hidden like a knob's. */
export const isSwitchPart = (component: Pick<Component, "kind">): boolean =>
  component.kind === "switch";

/** Every part that drives a panel control: the Inspector gives it the Panel rows. */
export const hasPanelControl = (component: Pick<Component, "kind">): boolean =>
  isPot(component) || isSwitchPart(component);

/**
 * The keys that only tie a switch to its control (the compiler's `controlReferenceKeys`, and `ControlSweep`, which nothing reads).
 * Beside the Panel rows they say the same thing again, so the Inspector keeps them behind Advanced.
 */
const CONTROL_KEYS = new Set(
  [
    "InterfaceControlId",
    "ControlId",
    "control_id",
    "Control",
    "ControlledBy",
    "Gang",
    "ControlName",
    "ControlRole",
    "PhysicalControl",
    "PanelLabel",
    "ControlSweep",
    "Group",
  ].map((key) => key.toLowerCase()),
);
export const isControlKey = (key: string): boolean => CONTROL_KEYS.has(key.toLowerCase());

/** Whether a switch part is a footswitch (the treadle of a pedal) and not a toggle on the panel, by what the part says of itself. */
function isFootswitchPart(component: Pick<Component, "properties">): boolean {
  const text = (key: string): string =>
    (propertyStringValue(component.properties[key]) ?? "").toLowerCase();
  return /foot|treadle|stomp/.test(text("SwitchType")) || text("Role") === "bypass";
}

type GroupSeed = Pick<ControlGroup, "id" | "name" | "role">;

/** The document with `group` in its list of groups, as it is when it is there already. */
function withGroup(document: CircuitDocument, group: GroupSeed): CircuitDocument {
  const groups = document.controlGroups ?? [];
  if (groups.some((existing) => existing.id === group.id)) return document;
  return { ...document, controlGroups: [...groups, { ...group, members: [] }] };
}

/** The group that lists the control, or the one the control's own `groupId` names. */
function groupOf(document: CircuitDocument, controlId: string): ControlGroup | undefined {
  const groups = document.controlGroups ?? [];
  const listed = groups.find((group) =>
    group.members?.some((member) => member.controlId === controlId),
  );
  if (listed) return listed;
  const named = document.deviceInterface?.controls.find(
    (control) => control.id === controlId,
  )?.groupId;
  return named === undefined ? undefined : groups.find((group) => group.id === named);
}

/**
 * The document with the control declared (`deviceInterface.controls`, which is what gives a panel control a label of its own) and
 * listed in `group`. The control is named for the part, as its `ControlId` says. A control already declared under that name is left
 * as it is.
 */
export function withControl(
  document: CircuitDocument,
  name: string,
  kind: "knob" | "switch" | "footswitch",
  group: GroupSeed = CONTROLS_GROUP,
): CircuitDocument {
  const controls = document.deviceInterface?.controls ?? [];
  if (controls.some((control) => control.id === name)) return document;
  const grouped = withGroup(document, group);
  const groups = grouped.controlGroups ?? [];
  return {
    ...grouped,
    deviceInterface: {
      ...grouped.deviceInterface,
      controls: [
        ...controls,
        {
          id: name,
          label: name,
          kind,
          role: "control",
          groupId: group.id,
        },
      ],
    },
    controlGroups: groups.map((existing) =>
      existing.id === group.id
        ? {
            ...existing,
            members: [
              ...(existing.members ?? []),
              { controlId: name, order: existing.members?.length ?? 0 },
            ],
          }
        : existing,
    ),
  };
}

/** The control a part drives: the declared one, else the name the compiler would give it (its `ControlId`, else its id). */
export function controlIdOf(document: CircuitDocument, component: Component): string {
  return (
    boundControlId(document, component) ??
    (propertyStringValue(component.properties.ControlId)?.trim() || component.id)
  );
}

/** What a part's panel control looks like to the Inspector. */
export interface PanelView {
  /** The control the part drives. */
  controlId: string;
  /** Whether the file declares it: without that it has no label or group of its own, and the player shows its id. */
  declared: boolean;
  /** The panel label a person gave it, or "" when the player shows its id. */
  label: string;
  /** The group it is in, or null when it is in none. */
  groupId: string | null;
  /** Every group, with how many controls it lists, in the file's order. */
  groups: readonly { id: string; name: string; hidden: boolean; count: number }[];
  /**
   * Where it stands among the controls it sits beside on the player (the same kind of control in its group), counted from 1 in the
   * order the group gives them; null when the file does not declare it, no group lists it, or it stands alone.
   */
  place: { index: number; count: number } | null;
}

export function panelOf(document: CircuitDocument, component: Component): PanelView {
  const controlId = controlIdOf(document, component);
  const control = document.deviceInterface?.controls.find(
    (candidate) => candidate.id === controlId,
  );
  const label = control?.label?.trim() ?? "";
  return {
    controlId,
    declared: control !== undefined,
    label: label === controlId ? "" : label,
    groupId: groupOf(document, controlId)?.id ?? null,
    groups: (document.controlGroups ?? []).map((group) => ({
      id: group.id,
      name: group.name,
      hidden: isGroupHidden(group),
      count: group.members?.length ?? 0,
    })),
    place: placeOf(document, controlId),
  };
}

/** What a control is on the panel, for telling which controls stand beside each other: knobs and toggles together, the rest apart. */
function classOf(control: DeviceInterfaceControl): string {
  return control.kind === "footswitch" || control.kind === "led" || control.kind === "jack"
    ? control.kind
    : "panel";
}

/**
 * The group that lists the control as a member: the one whose `order` numbers put it in its place. (A control a group only claims by
 * its own `groupId` has no member entry, so no place.)
 */
function listingGroup(document: CircuitDocument, controlId: string): ControlGroup | undefined {
  return (document.controlGroups ?? []).find((group) =>
    group.members?.some((member) => member.controlId === controlId),
  );
}

/**
 * The members of a group in the order the panel shows them: by `order` (a member without one by its place in the list), the order
 * the player sorts by and the Order row sets. The order the controls are declared in decides nothing once a group lists them.
 */
function inOrder(group: ControlGroup): readonly ControlGroupMember[] {
  return (group.members ?? [])
    .map((member, at) => ({ member, order: member.order ?? at, at }))
    .sort((a, b) => a.order - b.order || a.at - b.at)
    .map((entry) => entry.member);
}

/**
 * The controls this one is ordered among: the members of its group that are declared and of its class (see `classOf`), in the
 * group's order. A control in no group has none: order is a property of a group.
 */
function siblingsOf(document: CircuitDocument, controlId: string): string[] {
  const controls = document.deviceInterface?.controls ?? [];
  const own = controls.find((control) => control.id === controlId);
  const group = listingGroup(document, controlId);
  if (own === undefined || group === undefined) return [];
  return inOrder(group)
    .map((member) => controls.find((control) => control.id === member.controlId))
    .filter((control): control is DeviceInterfaceControl => control !== undefined)
    .filter((control) => classOf(control) === classOf(own))
    .map((control) => control.id);
}

function placeOf(document: CircuitDocument, controlId: string): PanelView["place"] {
  const siblings = siblingsOf(document, controlId);
  return siblings.length < 2
    ? null
    : { index: siblings.indexOf(controlId) + 1, count: siblings.length };
}

/**
 * The document with the part's control one place earlier (`-1`) or later (`1`) among the controls beside it in its group. This is the
 * group's `order` numbers and nothing else: the two members exchange numbers (and places in the list), or, when the group does not
 * number all its members, they are numbered from 0 in the order they show in, the two swapped. `deviceInterface.controls` is left as
 * it is. Nothing changes at either end, for a control in no group, or for one the file never declares.
 */
export function moveControl(
  document: CircuitDocument,
  component: Component,
  direction: -1 | 1,
): CircuitDocument {
  const controlId = controlIdOf(document, component);
  const siblings = siblingsOf(document, controlId);
  const at = siblings.indexOf(controlId);
  const neighbour = siblings[at + direction];
  const group = listingGroup(document, controlId);
  if (at < 0 || neighbour === undefined || group === undefined) return document;

  const listed = group.members ?? [];
  const numbered = listed.every((member) => member.order !== undefined);
  const members = numbered ? [...listed] : [...inOrder(group)];
  const a = members.findIndex((member) => member.controlId === controlId);
  const b = members.findIndex((member) => member.controlId === neighbour);
  const first = members[a] as ControlGroupMember;
  const second = members[b] as ControlGroupMember;
  members[a] = numbered ? { ...second, order: first.order } : second;
  members[b] = numbered ? { ...first, order: second.order } : first;
  return {
    ...document,
    controlGroups: (document.controlGroups ?? []).map((candidate) =>
      candidate.id === group.id
        ? {
            ...candidate,
            members: numbered
              ? members
              : members.map((member, index) => ({ ...member, order: index })),
          }
        : candidate,
    ),
  };
}

/** The document with the part's control declared, in the group a part of its kind starts in. */
function withDeclared(document: CircuitDocument, component: Component): CircuitDocument {
  const controlId = controlIdOf(document, component);
  if (document.deviceInterface?.controls.some((control) => control.id === controlId)) {
    return document;
  }
  return withControl(
    document,
    controlId,
    isSwitchPart(component) ? (isFootswitchPart(component) ? "footswitch" : "switch") : "knob",
    isTrimmer(component) ? TRIMMERS_GROUP : CONTROLS_GROUP,
  );
}

const mapControl = (
  document: CircuitDocument,
  controlId: string,
  change: (control: DeviceInterfaceControl) => DeviceInterfaceControl,
): CircuitDocument => ({
  ...document,
  deviceInterface: {
    ...document.deviceInterface,
    controls: (document.deviceInterface?.controls ?? []).map((control) =>
      control.id === controlId ? change(control) : control,
    ),
  },
});

/**
 * The document with the part's panel label set. Empty means none: the label goes back to the control's id, which is what the
 * player shows when a control has no label of its own (the file keeps a label for every control, so "none" is the id said again).
 */
export function setPanelLabel(
  document: CircuitDocument,
  component: Component,
  label: string,
): CircuitDocument {
  const declared = withDeclared(document, component);
  const controlId = controlIdOf(declared, component);
  const text = label.trim().replace(/\s+/g, " ");
  return mapControl(declared, controlId, (control) => ({ ...control, label: text || controlId }));
}

/** The document with the part's control listed in the group `groupId`, and in no other; null takes it out of every group. */
export function setPanelGroup(
  document: CircuitDocument,
  component: Component,
  groupId: string | null,
): CircuitDocument {
  // "No group" for a control the file never declared: there is nothing to take it out of, and nothing to declare it for.
  if (
    groupId === null &&
    !document.deviceInterface?.controls.some(
      (control) => control.id === controlIdOf(document, component),
    )
  )
    return document;
  const declared = withDeclared(document, component);
  const controlId = controlIdOf(declared, component);
  const before = new Set((document.controlGroups ?? []).map((group) => group.id));
  const groups = (declared.controlGroups ?? [])
    .map((group) => {
      const rest = (group.members ?? []).filter((member) => member.controlId !== controlId);
      if (group.id !== groupId)
        return rest.length === (group.members ?? []).length ? group : { ...group, members: rest };
      return { ...group, members: [...rest, { controlId, order: rest.length }] };
    })
    // Declaring the control put it in the group of its kind first; if it is moving on, that group was only made for the stop.
    .filter((group) => before.has(group.id) || (group.members?.length ?? 0) > 0);
  const moved = mapControl({ ...declared, controlGroups: groups }, controlId, (control) => {
    const { groupId: _gone, ...without } = control;
    return groupId === null ? without : { ...without, groupId };
  });
  return moved;
}

/** An id for a new group named `name`: its words in lowercase and joined by `-`, with a number if another group has it. */
function groupIdFor(document: CircuitDocument, name: string): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "group";
  const used = new Set((document.controlGroups ?? []).map((group) => group.id));
  let id = base;
  for (let number = 2; used.has(id); number++) id = `${base}-${number}`;
  return id;
}

/** The document with a new, empty group, and its id; null for a name with nothing in it. */
export function addPanelGroup(
  document: CircuitDocument,
  name: string,
  hidden = false,
): { document: CircuitDocument; id: string } | null {
  const text = name.trim().replace(/\s+/g, " ");
  if (text === "") return null;
  const id = groupIdFor(document, text);
  const group: ControlGroup = { id, name: text, role: hidden ? HIDDEN_ROLE : "panel", members: [] };
  return {
    document: { ...document, controlGroups: [...(document.controlGroups ?? []), group] },
    id,
  };
}

/**
 * The document with the group shown or hidden for the player. A group hidden is `role: hidden`; shown again it is `panel`, since the
 * role it had before is not kept (a file has one role per group). Nothing changes for a group already as asked.
 */
export function setGroupHidden(
  document: CircuitDocument,
  groupId: string,
  hidden: boolean,
): CircuitDocument {
  const groups = document.controlGroups ?? [];
  const group = groups.find((candidate) => candidate.id === groupId);
  if (!group || isGroupHidden(group) === hidden) return document;
  return {
    ...document,
    controlGroups: groups.map((candidate) =>
      candidate.id === groupId ? { ...candidate, role: hidden ? HIDDEN_ROLE : "panel" } : candidate,
    ),
  };
}

/** The label of a DIP switch's way, as the parts are numbered on the package: `SW1-3` is the third way of `SW1`. */
export const dipWayLabel = (componentId: string, way: number): string => `${componentId}-${way}`;

/** The way a control id names (`SW1.way3` of `SW1` is 3), or null when the id is not one of that part's ways. */
function wayOfControl(componentId: string, controlId: string): number | null {
  const prefix = `${componentId}.way`;
  if (!controlId.startsWith(prefix)) return null;
  const digits = controlId.slice(prefix.length);
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

/**
 * The document with one on/off control for each way of the DIP switch `componentId`, declared (`deviceInterface.controls`, id
 * `SW1.way1`, where the compiler looks for it) and listed in a group the player leaves out (`DIP_GROUP`; the group that already lists
 * way 1's control when there is one, so a person's choice of group holds for ways added later). Controls the part already has are left as
 * they are; ones for ways it no longer has are taken out, and out of the groups that list them. Nothing changes for a part that is not
 * a DIP switch.
 */
export function withDipWayControls(
  document: CircuitDocument,
  componentId: string,
): CircuitDocument {
  const part = document.components.find((component) => component.id === componentId);
  const ways = part && isDipSwitchComponent(part) ? dipWaysOf(part) : null;
  if (!part || ways === null) return document;

  const controls = document.deviceInterface?.controls ?? [];
  const isStale = (controlId: string): boolean => {
    const way = wayOfControl(componentId, controlId);
    return way !== null && way > ways;
  };
  const known = new Set(controls.map((control) => control.id));
  const missing = Array.from({ length: ways }, (_, index) => index + 1).filter(
    (way) => !known.has(dipWayControlId(componentId, way)),
  );
  if (missing.length === 0 && !controls.some((control) => isStale(control.id))) return document;

  const seed: GroupSeed =
    groupOf(document, dipWayControlId(componentId, 1)) ??
    document.controlGroups?.find((group) => group.id === DIP_GROUP.id) ??
    DIP_GROUP;
  const grouped = missing.length > 0 ? withGroup(document, seed) : document;
  const kept = controls.filter((control) => !isStale(control.id));
  const added = missing.map((way) => ({
    id: dipWayControlId(componentId, way),
    label: dipWayLabel(componentId, way),
    kind: "switch" as const,
    role: "control",
    groupId: seed.id,
  }));
  const groups = (grouped.controlGroups ?? []).map((group) => {
    const rest = (group.members ?? []).filter((member) => !isStale(member.controlId));
    if (group.id !== seed.id) {
      return rest.length === (group.members ?? []).length ? group : { ...group, members: rest };
    }
    return {
      ...group,
      members: [
        ...rest,
        ...added.map((control, index) => ({ controlId: control.id, order: rest.length + index })),
      ],
    };
  });
  return {
    ...grouped,
    deviceInterface: { ...grouped.deviceInterface, controls: [...kept, ...added] },
    controlGroups: groups,
  };
}

/** What a DIP switch's ways look like to the Inspector. */
export interface DipView {
  /** Each way: its control, its label on the package, and whether it rests closed. */
  ways: readonly { way: number; controlId: string; label: string; closed: boolean }[];
  /** The group that lists way 1's control (the ways go together), or null when none does. */
  group: { id: string; name: string; hidden: boolean; count: number } | null;
}

/** The ways of the DIP switch, or null for a part that is not one. */
export function dipViewOf(document: CircuitDocument, component: Component): DipView | null {
  const ways = isDipSwitchComponent(component) ? dipWaysOf(component) : null;
  if (ways === null) return null;
  const closed = dipClosedWays(component, ways);
  const group = groupOf(document, dipWayControlId(component.id, 1));
  return {
    ways: Array.from({ length: ways }, (_, index) => {
      const way = index + 1;
      const controlId = dipWayControlId(component.id, way);
      const declared = document.deviceInterface?.controls.find(
        (control) => control.id === controlId,
      );
      return {
        way,
        controlId,
        label: declared?.label?.trim() || dipWayLabel(component.id, way),
        closed: closed.has(way),
      };
    }),
    group: group
      ? {
          id: group.id,
          name: group.name,
          hidden: isGroupHidden(group),
          count: group.members?.length ?? 0,
        }
      : null,
  };
}
