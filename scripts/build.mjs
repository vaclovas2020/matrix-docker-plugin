// Bundles the plugin into dist/: plugin.json and one ES module, index.js, with the plugin's
// Tailwind build (src/styles.css) inside it. Matrix installs that folder, or a zip of it
// (scripts/zip.mjs).
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const cli = join(dirname(createRequire(import.meta.url).resolve("@tailwindcss/cli/package.json")), "dist/index.mjs");
const css = execFileSync(process.execPath, [cli, "--input", "src/styles.css", "--minify"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});

await rm("dist", { recursive: true, force: true });
await mkdir("dist");
await build({
  entryPoints: ["src/index.tsx"],
  outfile: "dist/index.js",
  bundle: true,
  format: "esm",
  target: "es2020",
  minify: true,
  legalComments: "none",
  // The JSX calls the app's React (src/react.ts), never a bundled copy.
  jsx: "transform",
  jsxFactory: "React.createElement",
  jsxFragment: "React.Fragment",
  // activate() adds it to the page.
  define: { MDK_CSS: JSON.stringify(css) },
  logLevel: "info",
});
await copyFile("plugin.json", "dist/plugin.json");
