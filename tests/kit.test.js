import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCsv, toCsv } from "../src/csv.js";
import { parseDate, parseMoney, parseYesNo, normName, nameSimilarity } from "../src/normalize.js";
import { mapHeaders } from "../src/headers.js";
import { judgePair, dedupe } from "../src/entities.js";
import { ruleCategory, classify } from "../src/classify.js";
import { assignTier } from "../src/tier.js";
import { vendorGaps } from "../src/gaps.js";
import { run } from "../src/pipeline.js";

test("csv round trip keeps commas, quotes and newlines", () => {
  const rows = [{ a: 'x, "y"', b: "line1\nline2" }, { a: "", b: "z" }];
  const back = parseCsv(toCsv(rows));
  assert.deepEqual(back.headers, ["a", "b"]);
  assert.deepEqual(back.records, rows);
});

test("dates in the formats banks actually export", () => {
  assert.equal(parseDate("2026-03-31").value, "2026-03-31");
  assert.equal(parseDate("3/31/26").value, "2026-03-31");
  assert.equal(parseDate("Mar 31, 2026").value, "2026-03-31");
  assert.equal(parseDate("Feb 2027").value, "2027-02-28");
  assert.equal(parseDate("Q2 2026").value, "2026-06-30");
  assert.equal(parseDate("46112").value, "2026-03-31");
  assert.equal(parseDate("Evergreen").value, null);
  assert.equal(parseDate("Evergreen").note, "evergreen");
  assert.equal(parseDate("").note, "blank");
});

test("money and yes/no", () => {
  assert.equal(parseMoney("$1,200,000"), 1200000);
  assert.equal(parseMoney("1.2M"), 1200000);
  assert.equal(parseMoney("120k"), 120000);
  assert.equal(parseMoney("$85K"), 85000);
  assert.equal(parseMoney("TBD"), null);
  assert.equal(parseYesNo("X"), true);
  assert.equal(parseYesNo("FALSE"), false);
  assert.equal(parseYesNo(""), null);
});

test("names: suffixes and punctuation do not split one company", () => {
  assert.equal(normName("Jack Henry & Associates, Inc."), normName("Jack Henry and Associates"));
  assert.equal(normName("Brink's"), normName("Brinks Company"));
  assert.ok(nameSimilarity("JHA", "Jack Henry & Associates") >= 0.7);
  assert.ok(nameSimilarity("Comcast Business", "Verizon Business") < 0.4, "a shared generic word is not a match");
});

test("headers map by rule, fuzzy rule, then recorded Claude answers", () => {
  const m = mapHeaders(["Vendor Name", "Last DD Review", "Cust. Facing"], "inventory");
  assert.equal(m[0].field, "vendor_name");
  assert.equal(m[1].field, "last_review");
  assert.equal(m[1].how, "rule-fuzzy");
  assert.equal(m[2].field, null);
  const m2 = mapHeaders(["Vendor Name", "Cust. Facing"], "inventory", { "inventory::Cust. Facing": { field: "customer_facing", confidence: 0.95 } });
  assert.equal(m2[1].field, "customer_facing");
  assert.equal(m2[1].how, "claude");
});

test("uncertain pairs go to review unless a recorded answer settles them", () => {
  assert.equal(judgePair("Okta", "Okta Inc").how, "rule-exact");
  assert.equal(judgePair("AWS", "Amazon Web Services").how, "review");
  const rec = { "amazon web services | aws": { same: true, confidence: 0.97, reason: "acronym" } };
  const v = judgePair("AWS", "Amazon Web Services", rec);
  assert.equal(v.same, true);
  assert.equal(v.how, "claude");
  const low = { "amazon web services | aws": { same: true, confidence: 0.6, reason: "maybe" } };
  assert.equal(judgePair("AWS", "Amazon Web Services", low).same, false, "low-confidence answers never merge");
  assert.equal(judgePair("AWS", "Amazon Web Services", rec, false).how, "review", "code-only mode ignores recorded answers");
});

test("dedupe keeps the latest dates and any critical flag", () => {
  const rows = [
    { _row: 2, vendor_name: "Okta", owner: null, soc_report_date: "2025-01-01", last_review: "2024-05-01", critical_flag: false, contract_end: "2026-01-01" },
    { _row: 3, vendor_name: "Okta Inc", owner: "S. Patel", soc_report_date: "2026-02-01", last_review: null, critical_flag: true, contract_end: "2027-01-01" },
  ];
  const { vendors, merges } = dedupe(rows);
  assert.equal(vendors.length, 1);
  assert.equal(merges.length, 1);
  assert.equal(vendors[0].owner, "S. Patel");
  assert.equal(vendors[0].soc_report_date, "2026-02-01");
  assert.equal(vendors[0].contract_end, "2027-01-01");
  assert.equal(vendors[0].critical_flag, true);
});

test("classification: rules on clear words, recorded Claude answer otherwise, low confidence ignored", () => {
  assert.equal(ruleCategory("Core banking platform"), "core_processing");
  assert.equal(ruleCategory("see contract"), null);
  const v = { vendor_name: "Temenos", description: "see contract" };
  assert.equal(classify(v).category, null);
  assert.equal(classify(v, { temenos: { category: "core_processing", confidence: 0.8, reason: "core vendor" } }).category, "core_processing");
  assert.equal(classify(v, { temenos: { category: "core_processing", confidence: 0.4, reason: "?" } }).category, null);
});

test("tiers follow category, customer data and spend; unknown services are held at high; the old critical flag is never silently dropped", () => {
  assert.equal(assignTier({ category: "office_supplies", annual_spend: 3000 }).tier, "low");
  assert.equal(assignTier({ category: "office_supplies", annual_spend: 80000 }).tier, "moderate");
  assert.equal(assignTier({ category: "software", npi_access: true, customer_facing: true }).tier, "high");
  assert.equal(assignTier({ category: null }).tier, "high");
  assert.equal(assignTier({ category: "core_processing" }).tier, "critical");
  const t = assignTier({ category: "facilities", critical_flag: true });
  assert.equal(t.tier, "critical");
  assert.ok(t.disagreement);
});

test("gaps: missing owner on a critical vendor blocks go-live; expired contract and stale SOC are caught", () => {
  const g = vendorGaps({ vendor_name: "X", tier: "critical", category: "core_processing", owner: null, contract_end: "2026-01-01", soc_report_date: "2025-01-01", last_review: "2026-06-01", npi_access: true, npi_effective: true, paid_12m: 10 }, "2026-12-15");
  const codes = g.map(x => x.code);
  assert.ok(codes.includes("no_owner"));
  assert.equal(g.find(x => x.code === "no_owner").severity, "block");
  assert.ok(codes.includes("contract_expired"));
  assert.ok(codes.includes("soc_stale"));
});

test("sample end to end: deterministic, nothing invented", () => {
  const args = { inventoryText: readFileSync("samples/vendor_inventory.csv", "utf8"), apText: readFileSync("samples/ap_vendor_master.csv", "utf8"), asOf: "2026-12-15", useClaude: false };
  const a = run(args), b = run(args);
  assert.deepEqual(a.summary, b.summary);
  assert.equal(a.summary.inventory_rows, 140);
  assert.ok(a.vendors.every(v => v.vendor_id && v.tier));
  assert.ok(a.yaml.includes("tiers:"));
  assert.ok(a.sql.startsWith("-- Generated"));
  // every vendor in the import traces back to a source row
  assert.ok(a.vendors.every(v => v.source_rows.length > 0));
});

test("dates: impossible dates are unreadable and day-first dates are read as such", () => {
  assert.equal(parseDate("2026-02-30").value, null);
  assert.equal(parseDate("25/12/2025").value, "2025-12-25");
  assert.equal(parseDate("12/25/2025").value, "2025-12-25");
});
