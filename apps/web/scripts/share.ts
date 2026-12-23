/** Builds the version of the demo that opens from a link: one folder of plain files, no server. */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { build } from "esbuild";

const web = resolve(import.meta.dirname, "..");
const out = join(web, "share-dist");
if (!existsSync(join(web, "recording/recording.json"))) {
  console.error("There is no recording yet. Make one with: npm run demo:record");
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
await build({
  entryPoints: { app: join(web, "share/main.tsx") },
  outdir: out,
  bundle: true,
  format: "iife",
  jsx: "automatic",
  target: "es2022",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".woff2": "dataurl" },
});
cpSync(join(web, "share/index.html"), join(out, "index.html"));
cpSync(join(web, "recording"), out, { recursive: true });
const files = (readdirSync(out, { recursive: true }) as string[]).filter((name) => statSync(join(out, name)).isFile());
console.log(`${files.length} files, ${(files.reduce((sum, name) => sum + statSync(join(out, name)).size, 0) / 1e6).toFixed(1)} MB in ${out}`);
