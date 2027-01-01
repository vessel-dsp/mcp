/**
 * Copies the code that draws a circuit and declares its panel controls from the website's schematic editor (MIT, `packages/editor/src/schematic/`) into
 * `src/drawing/`, so a project is saved as the editor would draw it. It is written there and never edited here:
 * `bun run sync-drawing [path to a website checkout]`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const website = process.argv[2] ?? "../website";
const into = new URL("../src/drawing/", import.meta.url);
mkdirSync(into, { recursive: true });
for (const name of ["draw-unwired", "agree-drawing", "dead-ends", "floating-wires", "with-origin", "panel-control", "dip-switch", "identity", "place-parts", "part-roles", "net-values"]) {
  const source = readFileSync(`${website}/packages/editor/src/schematic/${name}.ts`, "utf8");
  const text = source.replace(/from "\.\/([\w-]+)"/g, 'from "./$1.js"');
  const from = `// Copied from the website's schematic editor by scripts/sync-drawing.ts. Do not edit here.\n`;
  writeFileSync(new URL(`${name}.ts`, into), from + text);
}
