// R-SAFE — project integrity check. Run from the r-safe folder:  node tests/check-files.mjs
// Verifies: every HTML <script src>/<link href> exists, every static JS import resolves to a file,
// every named import is really exported, and (informational) which imports are dynamic.
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const fail = (m) => { failures++; console.log("FAIL  " + m); };
const pass = (m) => console.log("PASS  " + m);

// 1. HTML references
for (const html of readdirSync(root).filter((f) => f.endsWith(".html"))) {
  const src = readFileSync(join(root, html), "utf8");
  const refs = [...src.matchAll(/<(?:script|link)[^>]*(?:src|href)="([^"#?]+)"/g)].map((m) => m[1]).filter((r) => !/^https?:/.test(r));
  const links = [...src.matchAll(/<a[^>]*href="([^"#?]+\.html)"/g)].map((m) => m[1]);
  for (const r of [...refs, ...links]) existsSync(join(root, r)) ? pass(`${html} -> ${r}`) : fail(`${html} references missing file ${r}`);
}

// 2. JS imports and exports
const jsDir = join(root, "js");
const files = readdirSync(jsDir).filter((f) => f.endsWith(".js"));
const exportsOf = (code) => {
  const names = new Set();
  for (const m of code.matchAll(/export\s+(?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z0-9_$]+)/g)) names.add(m[1]);
  for (const m of code.matchAll(/export\s*\{([^}]+)\}/g)) m[1].split(",").forEach((n) => names.add(n.trim().split(/\s+as\s+/).pop()));
  return names;
};
for (const f of files) {
  const code = readFileSync(join(jsDir, f), "utf8");
  for (const m of code.matchAll(/import\s*\{([^}]+)\}\s*from\s*"(\.[^"]+)"/g)) {
    const target = join(jsDir, m[2]);
    if (!existsSync(target)) { fail(`js/${f} imports missing file ${m[2]}`); continue; }
    const have = exportsOf(readFileSync(target, "utf8"));
    for (const n of m[1].split(",").map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
      have.has(n) ? pass(`js/${f}: ${n} <- ${m[2]}`) : fail(`js/${f} imports "${n}" but ${m[2]} does not export it`);
    }
  }
  for (const m of code.matchAll(/import\s*\(\s*"(\.[^"]+)"\s*\)/g)) {
    existsSync(join(jsDir, m[1])) ? pass(`js/${f}: dynamic import ${m[1]} (optional)`) : fail(`js/${f} dynamic-imports missing file ${m[1]}`);
  }
}

// 3. Dashboard element IDs used by dashboard.js exist in dashboard.html
const html = readFileSync(join(root, "dashboard.html"), "utf8");
const dash = readFileSync(join(jsDir, "dashboard.js"), "utf8");
const ids = new Set([...dash.matchAll(/\$\("([A-Za-z0-9_]+)"\)/g)].map((m) => m[1]));
for (const id of ids) html.includes(`id="${id}"`) ? pass(`dashboard.html has #${id}`) : fail(`dashboard.js uses #${id} but dashboard.html has no such id`);

console.log(failures ? `\n${failures} problem(s) found.` : "\nAll file and import checks passed.");
process.exit(failures ? 1 : 0);
