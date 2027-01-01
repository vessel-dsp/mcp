import { type CircuitDocument, parseInterchangeYamlWithTopology, serializeInterchangeYaml } from "@vessel-dsp/core";
import { netsOf } from "./draw.js";
import { isDipSwitchComponent } from "./drawing/dip-switch.js";
import { CONTROLS_GROUP, hasPanelControl, panelOf, setPanelGroup, setPanelLabel } from "./drawing/panel-control.js";

export type Panel = {
  vdsp: string;
  /** The controls that were declared, or put in a group, here. */
  added: string[];
  /** The switches nobody named. The player hides a switch without a label, and only the one who wired it knows what it does. */
  unnamed: string[];
};

/**
 * The circuit with every knob and switch on its panel: declared under `deviceInterface.controls` and listed in a control group, as
 * the website's editor does for a part it adds. It is for a drawn circuit: core writes the nets anew from the wires, so to a file
 * without any nothing is added. A toggle the file does not declare is not guessed at: see `describeUnnamed`.
 */
export function declarePanel(source: string): Panel {
  const asSent: Panel = { vdsp: source, added: [], unnamed: [] };
  try {
    const { document } = parseInterchangeYamlWithTopology(source);
    const added: string[] = [];
    const unnamed: string[] = [];
    let next: CircuitDocument = document;
    for (const part of document.components) {
      if (!hasPanelControl(part) || isDipSwitchComponent(part)) continue;
      const before = panelOf(next, part);
      if (before.declared && before.groupId !== null) continue;
      if (!before.declared) {
        const declared = setPanelLabel(next, part, part.name);
        const control = declared.deviceInterface?.controls.find((c) => c.id === before.controlId);
        if (control?.kind === "switch") {
          unnamed.push(part.id);
          continue;
        }
        next = declared;
      } else {
        const groups = next.controlGroups ?? [];
        if (!groups.some((g) => g.id === CONTROLS_GROUP.id))
          next = { ...next, controlGroups: [...groups, { ...CONTROLS_GROUP, members: [] }] };
        next = setPanelGroup(next, part, CONTROLS_GROUP.id);
      }
      added.push(before.controlId);
    }
    if (added.length === 0) return { ...asSent, unnamed };
    const vdsp = serializeInterchangeYaml(next);
    return netsOf(vdsp) === netsOf(source) ? { vdsp, added, unnamed } : { ...asSent, unnamed };
  } catch {
    // The check says what is wrong with a file that cannot be read.
    return asSent;
  }
}

/** What to add to the file for a switch the player would hide. */
export function describeUnnamed({ unnamed }: Panel): string[] {
  return unnamed.map(
    (id) => `The switch ${id} has no panel control, so the player would hide it. Name it and its positions for what they do:
deviceInterface:
  controls:
    - id: ${id}
      label: "What it does"
      kind: switch
      role: control
      groupId: controls
controlGroups:
  - id: controls
    name: Controls
    role: panel
    members:
      - controlId: ${id}
        order: 0
and under the properties of ${id}:
      ControlId: ${id}
      Options: "First position,Second position"
Add to the lists the file has already, and keep the other controls in them.`,
  );
}

export const describeAdded = ({ added }: Panel): string[] =>
  added.length === 0 ? [] : [`Added to the panel's control group: ${added.join(", ")}.`];
