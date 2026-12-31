/**
 * Copies the file format pages of the docs site (https://vessel-dsp.github.io/core/) into `docs/`, where the build bundles them.
 * The pages are written in the `core` repo and never edited here: `bun run sync-docs [path to a core checkout]`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { FORMAT_PAGES } from "../src/formats";

const core = process.argv[2] ?? "../core";
const SITE = "https://vessel-dsp.github.io";
for (const page of Object.values(FORMAT_PAGES)) {
  const source = readFileSync(`${core}/docs/src/content/docs/formats/${page.source}.mdx`, "utf8");
  const [, front = "", body = ""] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source) ?? [];
  const title = /^title: (.*)$/m.exec(front)?.[1];
  if (!title || !body) throw new Error(`${page.source}.mdx has no title or no text`);
  if (/^(import|export) /m.test(body.replace(/```[\s\S]*?```/g, "")))
    throw new Error(`${page.source}.mdx has components, which are not plain Markdown`);
  const text = `# ${title}\n${body.replaceAll("](/core/", `](${SITE}/core/`)}`;
  writeFileSync(new URL(`../docs/${page.source}.md`, import.meta.url), text);
}
