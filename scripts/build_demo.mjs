// Copies the kit's modules, the sample files and the recorded answers into docs/, which
// GitHub Pages serves, then applies the shared page chrome. The page imports the same
// src/ code the CLI runs, so the browser and the CLI cannot drift apart.
import { cpSync, mkdirSync, existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";

mkdirSync("docs/app", { recursive: true });
mkdirSync("docs/data", { recursive: true });
for (const f of readdirSync("src")) cpSync(`src/${f}`, `docs/app/${f}`);
cpSync("samples/vendor_inventory.csv", "docs/data/vendor_inventory.csv");
cpSync("samples/ap_vendor_master.csv", "docs/data/ap_vendor_master.csv");
for (const f of ["data/claude/recorded.json", "data/claude/usage.json", "data/score.json"]) {
  if (existsSync(f)) cpSync(f, `docs/data/${f.split("/").pop()}`);
}
writeFileSync("docs/.nojekyll", "");
console.log("docs/ updated");
