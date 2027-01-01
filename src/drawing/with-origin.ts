// Copied from the website's schematic editor by scripts/sync-drawing.ts. Do not edit here.
import type { Component, Point } from "@vessel-dsp/core";

/**
 * A part as it looks while it is dragged: the same part with its origin and every terminal moved by
 * the difference. A terminal keeps all it has (`role`, `node`), because the chart names a pin and
 * picks a symbol from the role, and a part that loses it mid-drag changes its drawing: a jack's
 * tip and sleeve become anode and cathode, an op-amp stops being one.
 */
export function withOrigin(component: Component, origin: Point): Component {
  const dx = origin.x - component.origin.x;
  const dy = origin.y - component.origin.y;
  const terminals = component.terminals.map((t) => ({
    ...t,
    position: { x: t.position.x + dx, y: t.position.y + dy },
  }));
  return { ...component, origin, terminals };
}
