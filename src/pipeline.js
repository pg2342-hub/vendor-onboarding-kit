import { parseCsv } from "./csv.js";
import { mapHeaders, applyMapping } from "./headers.js";
import { parseDate, parseMoney, parseYesNo, normName, addMonths } from "./normalize.js";
import { classify } from "./classify.js";
import { dedupe, reconcileAp, candidatePairs } from "./entities.js";
import { assignTier, POLICY } from "./tier.js";
import { vendorGaps, shadowGaps } from "./gaps.js";
import { CATEGORIES, TIERS } from "./taxonomy.js";
import { workspaceYaml, loadSql, checklistMd } from "./emit.js";

export const IMPORT_COLUMNS = ["vendor_id", "vendor_name", "aliases", "category", "category_label", "tier", "tier_reasons", "owner", "contract_end", "annual_spend", "paid_12m", "npi_access", "customer_facing", "soc_report_date", "last_review", "next_review_due", "questionnaires", "source", "source_rows"];

function cleanInventory(rows) {
  return rows.map(r => {
    const ce = parseDate(r.contract_end);
    return {
      _row: r._row,
      vendor_name: (r.vendor_name || "").replace(/\s+/g, " ").trim(),
      description: r.description || "",
      owner: (r.owner || "").trim() || null,
      contract_end: ce.value,
      contract_note: ce.value ? null : (ce.note === "blank" ? null : ce.note),
      annual_spend: parseMoney(r.annual_spend),
      soc_report_date: parseDate(r.soc_report_date).value,
      last_review: parseDate(r.last_review).value,
      critical_flag: parseYesNo(r.critical_flag),
      npi_access: parseYesNo(r.npi_access),
      customer_facing: parseYesNo(r.customer_facing),
      notes: r.notes || "",
    };
  }).filter(r => r.vendor_name);
}

function cleanAp(rows) {
  return rows.map(r => ({
    _row: r._row,
    payee_name: (r.payee_name || "").replace(/\s+/g, " ").trim(),
    paid_12m: parseMoney(r.paid_12m) || 0,
    last_payment: parseDate(r.last_payment).value,
    gl_desc: r.gl_desc || "",
  })).filter(r => r.payee_name);
}

// Everything a person or Claude still has to decide, for scripts/claude_assist.mjs.
export function openQuestions(inventoryText, apText, recorded = {}) {
  const inv = parseCsv(inventoryText), ap = parseCsv(apText || "");
  const hm = [...mapHeaders(inv.headers, "inventory", recorded.headers).map(m => ({ ...m, kind: "inventory" })),
              ...mapHeaders(ap.headers, "ap", recorded.headers).map(m => ({ ...m, kind: "ap" }))];
  const unmappedHeaders = hm.filter(m => m.how === "unmapped").map(m => {
    const src = m.kind === "inventory" ? inv : ap;
    return { kind: m.kind, header: m.header, samples: src.records.map(r => r[m.header]).filter(Boolean).slice(0, 5) };
  });
  const invRows = cleanInventory(applyMapping(inv.records, mapHeaders(inv.headers, "inventory", recorded.headers)));
  const apRows = cleanAp(applyMapping(ap.records, mapHeaders(ap.headers, "ap", recorded.headers)));
  const invNames = [...new Set(invRows.map(r => r.vendor_name))];
  const apNames = [...new Set(apRows.map(r => r.payee_name))];
  const pairs = candidatePairs(invNames).map(([a, b, s]) => ({ a, b, score: +s.toFixed(2) }));
  for (const p of apNames) for (const n of invNames) {
    const c = candidatePairs([p, n]);
    if (c.length) pairs.push({ a: p, b: n, score: +c[0][2].toFixed(2) });
  }
  const vendors = new Map();
  invRows.forEach(r => vendors.set(normName(r.vendor_name), { vendor_name: r.vendor_name, description: r.description }));
  apRows.forEach(r => { const k = normName(r.payee_name); if (!vendors.has(k)) vendors.set(k, { vendor_name: r.payee_name, description: "", gl_desc: r.gl_desc }); });
  return { unmappedHeaders, pairs, vendors: [...vendors.values()] };
}

export function run({ inventoryText, apText = "", asOf, recorded = {}, useClaude = true, policy = POLICY }) {
  const rec = useClaude ? recorded : {};
  const inv = parseCsv(inventoryText), ap = parseCsv(apText);
  const invMap = mapHeaders(inv.headers, "inventory", rec.headers);
  const apMap = mapHeaders(ap.headers, "ap", rec.headers);
  if (!invMap.some(m => m.field === "vendor_name")) throw new Error("Could not find the vendor name column in the inventory file.");
  const invRows = cleanInventory(applyMapping(inv.records, invMap));
  const apRows = apMap.some(m => m.field === "payee_name") ? cleanAp(applyMapping(ap.records, apMap)) : [];

  const { vendors, merges, review } = dedupe(invRows, rec.pairs || {}, useClaude);
  const { shadows, apReview } = reconcileAp(vendors, apRows, rec.pairs || {}, useClaude);

  const finish = (v, source) => {
    const c = classify(v, rec.classifications || {}, useClaude);
    v.category = c.category; v.category_how = c.how; v.category_reason = c.reason; v.category_disagree = c.disagree;
    v.category_label = c.category ? CATEGORIES[c.category].label : "";
    const t = assignTier(v, policy);
    Object.assign(v, { tier: t.tier, tier_reasons: t.reasons, tier_reason: t.reason, disagreement: t.disagreement, npi_effective: t.npi_effective, customer_effective: t.customer_effective });
    v.next_review_due = v.last_review ? addMonths(v.last_review, policy.cadence_months[v.tier]) : asOf;
    v.questionnaires = [...policy.questionnaires[v.tier], ...(v.category === "fintech_partner" ? policy.fintech_extra : [])];
    v.source = source;
    return v;
  };
  vendors.forEach(v => finish(v, "inventory"));
  const shadowVendors = shadows.map(s => finish({
    vendor_name: s.payee_name, aliases: [], source_rows: s.ap_rows.map(r => "AP " + r), description: "", gl_desc: s.gl_desc,
    owner: null, contract_end: null, contract_note: null, annual_spend: null, paid_12m: s.paid_12m, last_payment: s.last_payment,
    soc_report_date: null, last_review: null, critical_flag: null, npi_access: null, customer_facing: null, notes: "",
  }, "ap_only"));
  // Small one-off payees (under $10K, low-risk type) are listed but not added to the inventory.
  const addShadow = shadowVendors.filter(s => s.paid_12m >= 10000 || (s.category && (s.tier === "critical" || s.tier === "high")));
  const all = [...vendors, ...addShadow].sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier) || a.vendor_name.localeCompare(b.vendor_name));
  all.forEach((v, i) => { v.vendor_id = "V" + String(i + 1).padStart(4, "0"); });

  const gaps = [];
  all.forEach(v => (v.source === "ap_only" ? shadowGaps(v) : vendorGaps(v, asOf, policy)).forEach(g => gaps.push({ ...g, vendor_id: v.vendor_id })));
  const order = { block: 0, fix: 1, note: 2 };
  gaps.sort((a, b) => order[a.severity] - order[b.severity] || TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier));

  const tiers = Object.fromEntries(TIERS.map(t => [t, all.filter(v => v.tier === t).length]));
  const headersAll = [...invMap, ...apMap];
  const result = {
    asOf, vendors: all, gaps, merges, review: [...review, ...apReview], shadows: addShadow,
    smallShadows: shadowVendors.filter(s => !addShadow.includes(s)),
    headerMap: { inventory: invMap, ap: apMap },
    summary: {
      inventory_rows: invRows.length, ap_rows: apRows.length,
      headers_total: headersAll.length, headers_mapped: headersAll.filter(m => m.field).length,
      headers_by_claude: headersAll.filter(m => m.how === "claude").length,
      vendors_from_inventory: vendors.length, merges: merges.length, merges_by_claude: merges.filter(m => m.how === "claude").length,
      review_pairs: review.length + apReview.length,
      shadow_vendors: addShadow.length, shadow_vendors_top: addShadow.filter(s => s.tier === "critical" || s.tier === "high").length,
      shadow_paid: Math.round(addShadow.reduce((a, s) => a + s.paid_12m, 0)),
      small_payees: shadowVendors.length - addShadow.length,
      vendors_total: all.length, tiers,
      classified_by: { claude: all.filter(v => v.category_how === "claude").length, rule: all.filter(v => v.category_how === "rule").length, none: all.filter(v => v.category_how === "none").length },
      blocking: gaps.filter(g => g.severity === "block").length,
      gaps_by_code: gaps.reduce((a, g) => ((a[g.code] = (a[g.code] || 0) + 1), a), {}),
    },
  };
  result.importRows = all.map(v => ({
    ...v, aliases: v.aliases, tier_reasons: v.tier_reasons.join("; "), npi_access: v.npi_effective, customer_facing: v.customer_effective,
    questionnaires: v.questionnaires.join("; "), source_rows: v.source_rows.join(" "),
  }));
  result.yaml = workspaceYaml(result, policy);
  result.sql = loadSql(result);
  result.checklist = checklistMd(result);
  return result;
}
