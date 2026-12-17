import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";

// Distribute a single file that still works with file:// and the network disabled.
const [template, style, script] = await Promise.all([
  readFile("template.html", "utf8"),
  readFile("style.css", "utf8"),
  build({
    entryPoints: ["app.ts"],
    target: "es2022",
    bundle: true,
    format: "iife",
    charset: "utf8",
    write: false,
    legalComments: "none",
  }),
]);
const page = template
  .replace("/* INLINE_STYLE */", () => style)
  .replace("/* INLINE_APP */", () => script.outputFiles[0].text.replace(/<\/script/gi, "<\\/script"));
await writeFile("dist/index.html", page);
console.log("Open dist/index.html directly in your browser.");
