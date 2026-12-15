// Checks the kit's output on the sample against samples/truth.json (what was seeded),
// once with code only and once with the recorded Claude answers. Writes data/score.json.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { run } from "../src/pipeline.js";
import { normName } from "../src/normalize.js";

const truth = JSON.parse(readFileSync("samples/truth.json", "utf8"));
const inventoryText = readFileSync("samples/vendor_inventory.csv", "utf8");
const apText = readFileSync("samples/ap_vendor_master.csv", "utf8");
const recorded = existsSync("data/claude/recorded.json") ? JSON.parse(readFileSync("data/claude/recorded.json", "utf8")) : null;

const rowOwner = new Map(); // inventory row -> truth vendor name
truth.vendors.forEach(v => v.inventory_rows.forEach(r => rowOwner.set(r, v.name)));
const nameOwner = new Map();
truth.vendors.forEach(v => [...v.names, ...v.ap_names].forEach(n => nameOwner.set(normName(n), v.name)));
truth.shadows.forEach(s => nameOwner.set(normName(s.ap_name), "shadow:" + s.name));
const catOf = new Map([...truth.vendors.map(v => [v.name, v.category]), ...truth.shadows.map(s => ["shadow:" + s.name, s.category])]);

function score(useClaude) {
  const r = run({ inventoryText, apText, asOf: truth.as_of, recorded: recorded || {}, useClaude });
  const inv = r.vendors.filter(v => v.source === "inventory");
  const owners = v => [...new Set(v.source_rows.map(x => rowOwner.get(x)))];
  const falseMerges = inv.filter(v => owners(v).length > 1).map(v => owners(v));
  let dupSeeded = 0, dupResolved = 0;
  truth.vendors.forEach(t => {
    if (t.inventory_rows.length < 2) return;
    dupSeeded += t.inventory_rows.length - 1;
    const holders = new Set(t.inventory_rows.map(row => inv.findIndex(v => v.source_rows.includes(row))));
    if (holders.size === 1) dupResolved += t.inventory_rows.length - 1;
  });
  const shadowNames = r.shadows.map(s => nameOwner.get(normName(s.vendor_name)) || "unknown:" + s.vendor_name);
  const falseShadows = shadowNames.filter(n => !n.startsWith("shadow:"));
  const realShadowsOver10k = truth.shadows.filter(s => s.paid >= 10000).map(s => "shadow:" + s.name);
  const shadowsFound = realShadowsOver10k.filter(n => shadowNames.includes(n)).length;
  let catRight = 0, catTotal = 0, unclassified = 0; const wrong = [];
  [...inv.map(v => [v, owners(v)[0]]), ...r.shadows.map((s, i) => [s, shadowNames[i]])].forEach(([v, owner]) => {
    const want = catOf.get(owner); if (!want) return;
    catTotal++;
    if (!v.category) unclassified++;
    else if (v.category === want) catRight++;
    else wrong.push({ vendor: v.vendor_name, got: v.category, want });
  });
  const retireFound = truth.retire.filter(n => r.gaps.some(g => g.code === "retire_candidate" && owners(inv.find(v => v.vendor_id === g.vendor_id) || { source_rows: [] })[0] === n)).length;
  return {
    setup: useClaude ? "Code + recorded Claude answers" : "Code only",
    headers_mapped: `${r.summary.headers_mapped}/${r.summary.headers_total}`,
    duplicate_rows_resolved: dupResolved, duplicate_rows_seeded: dupSeeded, false_merges: falseMerges.length, false_merge_detail: falseMerges,
    review_queue: r.summary.review_pairs,
    shadow_vendors_found: shadowsFound, shadow_vendors_seeded: realShadowsOver10k.length, false_shadows: falseShadows.length, false_shadow_detail: falseShadows,
    categories_right: catRight, categories_total: catTotal, unclassified, category_errors: wrong,
    retire_found: retireFound, retire_seeded: truth.retire.length,
    vendors_total: r.summary.vendors_total, blocking: r.summary.blocking, tiers: r.summary.tiers,
  };
}

const out = { as_of: truth.as_of, seeded: truth.seeded, code_only: score(false), with_claude: recorded ? score(true) : null };
mkdirSync("data", { recursive: true });
writeFileSync("data/score.json", JSON.stringify(out, null, 1) + "\n");
const show = s => s && console.log(`${s.setup}: dupes ${s.duplicate_rows_resolved}/${s.duplicate_rows_seeded} (false merges ${s.false_merges}), shadows ${s.shadow_vendors_found}/${s.shadow_vendors_seeded} (false ${s.false_shadows}), categories ${s.categories_right}/${s.categories_total} (unclassified ${s.unclassified}), headers ${s.headers_mapped}, review ${s.review_queue}, retire ${s.retire_found}/${s.retire_seeded}`);
show(out.code_only); show(out.with_claude);
