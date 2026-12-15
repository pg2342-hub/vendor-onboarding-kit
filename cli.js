#!/usr/bin/env node
// vendor-onboarding-kit: turn a bank's vendor inventory export (and its AP vendor master)
// into an import file, workspace config, gap list, SQL load file and go-live checklist.
//
//   node cli.js --inventory inventory.csv [--ap ap.csv] [--as-of 2026-12-15] [--out out/] [--no-claude]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { run, IMPORT_COLUMNS } from "./src/pipeline.js";
import { toCsv } from "./src/csv.js";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf("--" + k); return i >= 0 ? args[i + 1] : d; };
const inventory = opt("inventory");
if (!inventory) { console.error("usage: node cli.js --inventory file.csv [--ap ap.csv] [--as-of YYYY-MM-DD] [--out dir] [--recorded data/claude/recorded.json] [--no-claude]"); process.exit(2); }
const ap = opt("ap");
const out = opt("out", "out");
const asOf = opt("as-of", new Date().toISOString().slice(0, 10));
const recPath = opt("recorded", "data/claude/recorded.json");
const useClaude = !args.includes("--no-claude") && existsSync(recPath);
const recorded = useClaude ? JSON.parse(readFileSync(recPath, "utf8")) : {};

const r = run({ inventoryText: readFileSync(inventory, "utf8"), apText: ap ? readFileSync(ap, "utf8") : "", asOf, recorded, useClaude });
mkdirSync(out, { recursive: true });
writeFileSync(`${out}/import.csv`, toCsv(r.importRows, IMPORT_COLUMNS));
writeFileSync(`${out}/gaps.csv`, toCsv(r.gaps, ["vendor_id", "vendor", "tier", "severity", "code", "detail"]));
writeFileSync(`${out}/review_queue.csv`, toCsv(r.review, ["a", "b", "score", "how", "reason"]));
writeFileSync(`${out}/workspace.yaml`, r.yaml);
writeFileSync(`${out}/load.sql`, r.sql);
writeFileSync(`${out}/checklist.md`, r.checklist);
writeFileSync(`${out}/summary.json`, JSON.stringify(r.summary, null, 2) + "\n");
const s = r.summary;
console.log(`${s.inventory_rows} inventory rows + ${s.ap_rows} AP rows -> ${s.vendors_total} vendors (${s.merges} merges, ${s.shadow_vendors} added from AP)`);
console.log(`tiers: ${Object.entries(s.tiers).map(([k, v]) => `${v} ${k}`).join(", ")}; ${s.blocking} blocking gaps; ${s.review_pairs} pairs to review`);
console.log(`wrote ${out}/import.csv, gaps.csv, review_queue.csv, workspace.yaml, load.sql, checklist.md, summary.json${useClaude ? "" : " (code only, no Claude answers)"}`);
