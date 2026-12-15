// Builds the two sample files (a messy vendor inventory and an AP vendor master) plus
// samples/truth.json, which records what was seeded so scripts/score.mjs can check the kit.
// Deterministic: same seed, same files.
import { writeFileSync } from "node:fs";
import { CATALOG, SHADOWS } from "./catalog.mjs";
import { CATEGORIES } from "../src/taxonomy.js";
import { toCsv } from "../src/csv.js";

const AS_OF = "2026-12-15";
let seed = 20261215;
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = a => a[Math.floor(rnd() * a.length)];
const chance = p => rnd() < p;

const OWNERS = ["D. Okafor", "M. Reyes", "J. Lindqvist", "S. Patel", "A. Romano", "K. Brennan", "T. Nakamura", "L. Haddad", "R. Feld", "C. Ortiz"];
const GL = {
  core_processing: "Data processing", digital_banking: "Data processing", card_processing: "Card program expense", payments: "Data processing",
  fintech_partner: "Partner program expense", cloud_hosting: "Software subscriptions", cybersecurity: "Software subscriptions",
  kyc_aml_fraud: "Software subscriptions", lending: "Loan expense", collections: "Collection expense", print_mail: "Printing and postage",
  atm_branch_tech: "Equipment maintenance", data_analytics: "Software subscriptions", hr_payroll: "Employee benefits admin",
  software: "Software subscriptions", telecom_network: "Telephone and data lines", professional_services: "Professional fees",
  marketing: "Marketing", courier_armored: "Courier", insurance: "Insurance premiums", facilities: "Occupancy", office_supplies: "Supplies",
};
const SPEND = { critical: [180000, 1400000], high: [40000, 420000], moderate: [12000, 160000], low: [2000, 60000] };

const shift = (days) => { const d = new Date(AS_OF + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
function fmtDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  return pick([iso, iso, `${m}/${d}/${String(y).slice(2)}`, `${m}/${d}/${y}`, `${mon} ${d}, ${y}`, `${mon} ${y}`,
    String(Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000))]);
}
function fmtMoney(n) {
  return pick([`$${n.toLocaleString("en-US")}`, String(n), `${Math.round(n / 1000)}k`, n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1000)}K`, `$${n.toLocaleString("en-US")}.00`]);
}
const yn = v => (v ? pick(["Y", "Yes", "y", "X", "TRUE"]) : pick(["N", "No", "n", "FALSE", ""]));

const inv = [], ap = [], truth = { as_of: AS_OF, vendors: [], shadows: [], retire: [], seeded: {} };
let apId = 40100;
const retireSet = new Set(["Gusto", "Dropbox Sign", "Temenos", "Mower", "Finxact", "Hummingbird"]);
const expiring = new Set(["Alkami Technology", "Socure", "Okta", "Box", "Kore.ai", "Lob"]);
const flagFlip = new Set(["Plaid", "Glia", "Snowflake", "Iron Mountain", "Broadridge", "Kasasa", "Velocity Portfolio Group", "Workday"]);

CATALOG.forEach(([name, cat, desc, variants]) => {
  const c = CATEGORIES[cat];
  const base = c.base;
  const [lo, hi] = SPEND[base];
  const spend = Math.round((lo + rnd() * (hi - lo)) / 500) * 500;
  const retire = retireSet.has(name);
  let contractEnd = retire ? shift(-Math.floor(60 + rnd() * 400))
    : expiring.has(name) ? shift(Math.floor(10 + rnd() * 75))
    : chance(0.06) ? shift(-Math.floor(20 + rnd() * 200)) : shift(Math.floor(100 + rnd() * 900));
  const contractCell = chance(0.09) ? pick(["Evergreen", "auto-renew", "", "TBD", "see notes"]) : fmtDate(contractEnd);
  const socNeeded = base === "critical" || base === "high";
  const soc = socNeeded ? (chance(0.16) ? "" : fmtDate(shift(-Math.floor(rnd() * 900)))) : (chance(0.2) ? fmtDate(shift(-Math.floor(rnd() * 500))) : "");
  const review = chance(0.08) ? "" : fmtDate(shift(-Math.floor(30 + rnd() * 1100)));
  const critical = flagFlip.has(name) ? base !== "critical" : base === "critical";
  const row = {
    "Vendor Name": name,
    "Svc Description": desc,
    "Rel. Owner": chance(0.13) ? "" : pick(OWNERS),
    "Contract Exp.": contractCell,
    "Annual Spend ($)": chance(0.1) ? pick(["", "TBD", "varies"]) : fmtMoney(spend),
    "SOC Rpt Date": soc,
    "Last DD Review": review,
    "Critical? (Y/N)": yn(critical),
    "Access to NPI": chance(0.25) ? "" : yn(c.npi),
    "Cust. Facing": chance(0.3) ? "" : yn(c.customer),
    "Notes": chance(0.12) ? pick(["renewal in negotiation", "per CFO", "owner left bank", "moved from old system", "check w/ IT"]) : "",
    "Primary Contact": chance(0.5) ? `${pick(["acct", "support", "csm", "billing"])}@${name.toLowerCase().replace(/[^a-z]/g, "").slice(0, 12)}.example` : "",
  };
  const rows = [row];
  // a duplicate row typed in later by someone else, with a different spelling
  const nonApVariants = variants.filter(v => v !== v.toUpperCase());
  if (nonApVariants.length && chance(0.55)) {
    rows.push({ ...row, "Vendor Name": nonApVariants[0], "Rel. Owner": chance(0.5) ? "" : pick(OWNERS),
      "Svc Description": chance(0.5) ? "" : desc, "SOC Rpt Date": chance(0.5) ? "" : soc, "Last DD Review": chance(0.5) ? fmtDate(shift(-Math.floor(400 + rnd() * 600))) : review,
      "Notes": "dup? entered by branch ops" });
  } else if (chance(0.12)) {
    rows.push({ ...row, "Vendor Name": chance(0.5) ? name.toUpperCase() + " " : name.replace(/ /, "  ") + ", Inc.", "Notes": "" });
  }
  const invRows = rows.map(r => { inv.push(r); return inv.length + 1; });
  const apNames = [];
  if (!retire) {
    const apName = variants.find(v => v === v.toUpperCase()) || (chance(0.5) ? name.toUpperCase() : name);
    const paid = Math.round(spend * (0.7 + rnd() * 0.5));
    ap.push({ VENDOR_NO: String(apId++), REMIT_NAME: apName, TTM_PAID: paid.toFixed(2), LAST_CHK_DT: fmtDate(shift(-Math.floor(rnd() * 120))), GL_ACCT: "6" + Math.floor(100 + rnd() * 800), GL_ACCT_DESC: GL[cat] });
    apNames.push(apName);
    if (chance(0.1)) { // second AP vendor number for the same company (new remit address)
      ap.push({ VENDOR_NO: String(apId++), REMIT_NAME: name, TTM_PAID: Math.round(spend * 0.1).toFixed(2), LAST_CHK_DT: fmtDate(shift(-Math.floor(rnd() * 300))), GL_ACCT: "6" + Math.floor(100 + rnd() * 800), GL_ACCT_DESC: GL[cat] });
      apNames.push(name);
    }
  }
  truth.vendors.push({ name, category: cat, inventory_rows: invRows, names: rows.map(r => r["Vendor Name"]), ap_names: apNames, retire });
  if (retire) truth.retire.push(name);
});

SHADOWS.forEach(([name, cat, paid]) => {
  ap.push({ VENDOR_NO: String(apId++), REMIT_NAME: chance(0.5) ? name.toUpperCase() + " INC" : name, TTM_PAID: paid.toFixed(2), LAST_CHK_DT: fmtDate(shift(-Math.floor(rnd() * 90))), GL_ACCT: "6" + Math.floor(100 + rnd() * 800), GL_ACCT_DESC: GL[cat] });
  truth.shadows.push({ name, category: cat, paid, ap_name: ap.at(-1).REMIT_NAME });
});

// shuffle inventory rows so duplicates are not next to each other, then fix up row numbers in truth
const order = inv.map((r, i) => [rnd(), i]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
const newPos = new Map(order.map((oldIdx, newIdx) => [oldIdx + 2, newIdx + 2]));
const invShuffled = order.map(i => inv[i]);
truth.vendors.forEach(v => { v.inventory_rows = v.inventory_rows.map(r => newPos.get(r)); });
const apShuffled = ap.map(r => [rnd(), r]).sort((a, b) => a[0] - b[0]).map(x => x[1]);

truth.seeded = {
  inventory_rows: invShuffled.length, unique_vendors: CATALOG.length,
  duplicate_rows: invShuffled.length - CATALOG.length, ap_rows: apShuffled.length,
  shadow_vendors: SHADOWS.length, shadow_vendors_over_10k: SHADOWS.filter(s => s[2] >= 10000).length,
  retire_candidates: truth.retire.length,
};
writeFileSync("samples/vendor_inventory.csv", toCsv(invShuffled));
writeFileSync("samples/ap_vendor_master.csv", toCsv(apShuffled));
writeFileSync("samples/truth.json", JSON.stringify(truth, null, 2) + "\n");
console.log(truth.seeded);
