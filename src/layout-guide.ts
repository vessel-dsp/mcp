/** The layout files an agent writes, and how. The full rules are in `docs/`; this is the way of working and the mistakes that cost a round. */
export const LAYOUT_KINDS = ["vero", "perf", "pcb", "enclosure"] as const;
export type LayoutKind = (typeof LAYOUT_KINDS)[number];

const STEPS = `How to work:
1. Read the circuit with get_my_project. A board is made for the circuit as it is saved, so finish the circuit first.
2. New board: call get_board_parts. It gives every part with its pin names, every pad, every net, and an empty board file.
   Existing board: call get_layout_file, and keep what you were not asked to change. Its hash is needed to save.
3. Write the file. Place the parts in signal order, then join each net.
4. Call check_layout_file, mend what it says, and check again. Do a few parts at a time: it is easier to mend.
5. Ask the user, then call save_layout_file. Give them the link and say that they should look at the board before they build it.

Rules for every board:
- Use the part ids, families, values, pin names and pad names exactly as get_board_parts gives them. A part without a value has - there.
- Every part and every pad must be on the board once. Knobs, jacks, switches and LEDs in the box are pads, not parts.
- Write no NET lines and no picture rows or maps: they are worked out from the circuit and the board. The record beside the file (.json) is
  written for you too.
- Keep the board small enough for its box. A 1590B, the usual one, takes up to 21 x 22 holes, either way round, and a 1590BB up to 34 x 30. Do not put
  all the parts in one long line: use several short rows. If a circuit needs more room, say so and name the larger box. The check does not say when a board is too big for the box.
- One lead or wire in a hole. Two nets must not touch. Every net must be joined.
- In a name or value, write a space as %20, a comma as %2C, a colon as %3A, an equals sign as %3D and a percent sign as %25.
- No problems from the check means the board matches the circuit by the editor's rules. It does not mean that the pedal was built and works.`;

/** The same low-pass filter on each kind of board. The website's own check finds no problem in them (`packages/board/tests/mcp-examples.test.ts` there). */
export const LAYOUT_EXAMPLES: Record<LayoutKind, string> = {
  vero: `VERO 4x4 names=exact
     1  2  3  4
A    .  .  .  .
B    .  .  .  .
C    .  .  .  .
D    .  .  .  .
PART RMIN resistor 1k anode:2C,cathode:2B
PART C1 film 10n anode:3A,cathode:3D
WIRE V1.anode 4C
WIRE V1.cathode 2D
WIRE Cutoff.anode 4A
WIRE Cutoff.cathode 1B
WIRE Cutoff.wiper 4B
WIRE O1.anode 1A
WIRE O1.cathode 4D
WIRE GND 1D
`,
  perf: `PERF 8x9 title="low-pass"
PART C1 film 10n anode:2F,cathode:4F
PART RMIN resistor 1k anode:2G,cathode:5G
PAD Cutoff.anode 1C
PAD Cutoff.cathode 5C
PAD Cutoff.wiper 3C
PAD GND 4I
PAD O1.anode 1A
PAD O1.cathode 6I
PAD V1.anode 1I
PAD V1.cathode 8I
TRACE 0 1A-1F 1F-2F
TRACE 1 4F-4I 4I-8I
TRACE 2 3C-5C 5C-5G
TRACE 3 1G-1I 1G-2G
`,
  pcb: `PCB/v1 10x11 copper=1 pour=off title="low-pass"
PART C1 film 10n anode:3,7;cathode:5,7 rot=0
PART RMIN resistor 1k anode:3,9;cathode:7,9 rot=0
PAD Cutoff.anode 2,4
PAD Cutoff.cathode 7,4
PAD Cutoff.wiper 4,4
PAD GND 5,10
PAD O1.anode 2,2
PAD O1.cathode 7,10
PAD V1.anode 2,10
PAD V1.cathode 9,10
TRACE bottom 0 2,2 2,7 3,7
TRACE bottom 1 5,7 5,10 9,10
TRACE bottom 2 4,4 7,4 7,9
TRACE bottom 3 2,10 2,9 3,9
`,
  enclosure: `enclosure/v1
box 1590B portrait
board low-pass.pcb
panel jacks=sides dc=top jack=nys229 socket=barrel battery=0 bezel=chrome
`,
};

const KINDS: Record<LayoutKind, string> = {
  vero: `Veroboard (.vero): each lettered row is one copper strip, and everything on a strip is joined.
- Two pins of different nets on one strip need a cut (X) between them. Put X in the row's picture, in a hole with nothing in it. It is the only
  mark that is read; write . everywhere else. In a saved file o is a pin, # a part's body, w a wire and L a link. A row line starts with its letter and the marks start at the sixth character.
- A hole is written 5C: column 5, row C. Two-pin parts normally stand across strips, in one column.
- A dip8 straddles two columns three apart, pins 1 to 4 down one and 5 to 8 up the other: cut each of its four strips between them.
- A transistor (to92) has its three pins in three rows next to each other, in one column.
- LINK 1A-1C joins two strips. It takes the hole at each end, and it must not pass over a wire's hole. Put the wires (WIRE) in the first or last column or row.`,
  perf: `Perfboard (.perf): plain pads with no copper. You lay all of it, underneath, as TRACE lines.
- A hole is written 5E: column 5, row E. TRACE <net number> 1A-1F 1F-2F: each run is straight or exactly diagonal.
- Traces of different nets must not share a hole or cross. To get past one, go round it, or use JUMPER J1 3B-3F.
- A resistor or diode lies flat unless the circuit says it stands, so give it room: 3 holes or more.
- A dip8 straddles two columns three apart, pins 1 to 4 down one and 5 to 8 up the other.`,
  pcb: `PCB (.pcb): a printed circuit board on a 0.1 inch grid, which the website exports as Gerber files for a factory.
- A point is column,row: 3,9. Pads are name:col,row joined by ;. TRACE <top|bottom> <net number> <point> <point> ...; each step is straight or at 45
  degrees.
- copper=1 has the bottom layer only, and LINK 3,4 8,4 <net number> is a wire over the top. copper=2 has both: a VIA 5,5 changes layer, and so does any pad.
- pour=ground fills the bottom with ground, which joins most ground pads for you. It is the usual choice. Keep parts of the fill from being cut off.
- Footprints at rot=0, from pad 1. To the right: resistor 4, diode 3, film 2, ceramic, electrolytic and led 1. Downwards: to92 has its three pads in
  one column, one apart (2,3 2,4 2,5); dip8 has pads 1 to 4 down one column and 5 to 8 up the column three to the right. rot=90 is a quarter turn
  clockwise: right becomes down, and down becomes left. rot=180 swaps the two ends of a resistor. A two-pin part may be any length along a row or column.
- onboard= in the first line says which controls are soldered to the board: pots, jacks and dc joined by +, or none. Ask get_board_parts with the same
  onboard: the parts and pads change with it.`,
  enclosure: `Enclosure (.enclosure): the box, the board in it, and the panel. It holds choices only, so a file of four lines is complete.
- Save the board first and name it on the board line.
- Use the box the circuit names under appearance.enclosure. If it names none, 1590B is the usual start; 125B and 1590BB are larger.
- Leave out pose and at, so the website places the board, and leave out every hole line. Leave out part lines too, unless the user wants a control in a
  certain place: part 0 30 VOLUME is the middle of the hole in millimetres from the middle of the lid, x to the right and y up.
- jacks=sides or top, dc=top, left, right or none. A setting line gives a control its label: setting {"id":"VOLUME","label":{"text":"LOUD"}}.
- Name it <project>.enclosure. A board saved later does not change this file: check it again then.
- The inside sizes of the boxes are worked out, not measured. The user should measure the real box before drilling.`,
};

export const layoutGuide = (kind: LayoutKind): string =>
  `${STEPS}

${KINDS[kind]}

A complete example, a low-pass filter${kind === "enclosure" ? ", in its box" : ""}:

${LAYOUT_EXAMPLES[kind]}
Every field and every refusal is in get_format_docs, format "${kind}".`;
