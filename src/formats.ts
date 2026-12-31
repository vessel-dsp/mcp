import boards from "../docs/boards.md" with { type: "text" };
import enclosure from "../docs/enclosure.md" with { type: "text" };
import vdsp from "../docs/index.md" with { type: "text" };
import panel from "../docs/interface.md" with { type: "text" };
import pcb from "../docs/pcb.md" with { type: "text" };
import perf from "../docs/perf.md" with { type: "text" };
import programs from "../docs/programs-and-firmware.md" with { type: "text" };
import vero from "../docs/vero.md" with { type: "text" };
import vocabulary from "../docs/vocabulary.md" with { type: "text" };

/** The file format pages, by the name an agent asks for. `source` is the page's file in the `core` repo's docs. */
export const FORMAT_PAGES = {
  vdsp: { source: "index", text: vdsp, about: "the .vdsp circuit file: schema versions, audio block, YAML rules" },
  vocabulary: { source: "vocabulary", text: vocabulary, about: ".vdsp property names and values: taper, polarity, LED colour" },
  panel: { source: "interface", text: panel, about: ".vdsp knobs, switches, jacks and front panel" },
  programs: { source: "programs-and-firmware", text: programs, about: ".vdsp DSP chips, microcontrollers and power" },
  boards: { source: "boards", text: boards, about: "how board files, sidecars and the circuit hash fit together" },
  vero: { source: "vero", text: vero, about: "the .vero stripboard layout" },
  perf: { source: "perf", text: perf, about: "the .perf perfboard layout" },
  pcb: { source: "pcb", text: pcb, about: "the .pcb circuit board layout" },
  enclosure: { source: "enclosure", text: enclosure, about: "the .enclosure file: the box, the board in it, the panel" },
} as const;

export type FormatName = keyof typeof FORMAT_PAGES;
export const FORMAT_NAMES = Object.keys(FORMAT_PAGES) as [FormatName, ...FormatName[]];
