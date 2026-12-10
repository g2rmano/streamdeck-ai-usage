import { mkdirSync, writeFileSync } from "node:fs";
import { context, build } from "esbuild";

const outdir = "com.gege.ai-usage.sdPlugin/bin";
mkdirSync(outdir, { recursive: true });
// Stream Deck runs bin/plugin.js; mark the folder as ESM so Node never guesses.
writeFileSync(`${outdir}/package.json`, JSON.stringify({ type: "module" }) + "\n");

/** @type {import("esbuild").BuildOptions} */
const options = {
  entryPoints: ["src/plugin.ts"],
  outfile: `${outdir}/plugin.js`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: "linked",
  legalComments: "none",
  // `ws` (inside the SDK) is CommonJS and calls require(); give the ESM bundle one.
  banner: {
    js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);',
  },
  logLevel: "info",
};

if (process.argv.includes("--watch")) {
  const ctx = await context(options);
  await ctx.watch();
  console.log("watching…");
} else {
  await build(options);
}
