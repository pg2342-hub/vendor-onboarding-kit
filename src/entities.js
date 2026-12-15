import { normName, nameSimilarity } from "./normalize.js";

export const pairKey = (a, b) => [normName(a), normName(b)].sort().join(" | ");

// Decide whether two names are the same company.
// rule-exact: same normalized name. rule-close: near-identical spelling.
// claude: an uncertain pair Claude judged the same (recorded, still listed for a person to confirm).
// review: uncertain and no answer yet, so the pair is NOT merged and goes to the review queue.
export function judgePair(a, b, recordedPairs = {}, useClaude = true) {
  const na = normName(a), nb = normName(b);
  if (na && na === nb) return { same: true, how: "rule-exact", score: 1 };
  const sim = nameSimilarity(a, b);
  if (sim >= 0.86) return { same: true, how: "rule-close", score: +sim.toFixed(2) };
  const r = useClaude ? recordedPairs[pairKey(a, b)] : null;
  if (r) return { same: r.same && r.confidence >= 0.8, how: "claude", score: +sim.toFixed(2), reason: r.reason, confidence: r.confidence };
  if (sim < 0.4) return { same: false, how: "rule-far", score: +sim.toFixed(2) };
  return { same: false, how: "review", score: +sim.toFixed(2) };
}

function uf(n) {
  const p = [...Array(n).keys()];
  const find = i => (p[i] === i ? i : (p[i] = find(p[i])));
  return { find, union: (a, b) => { p[find(a)] = find(b); } };
}

const latest = vals => vals.filter(Boolean).sort().at(-1) || null;
const firstVal = vals => vals.find(v => v !== null && v !== undefined && v !== "") ?? null;

export function candidatePairs(names) {
  const out = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const s = nameSimilarity(names[i], names[j]);
    if (s >= 0.4 && s < 0.86 && normName(names[i]) !== normName(names[j])) out.push([names[i], names[j], s]);
  }
  return out;
}

// rows: cleaned inventory rows. Returns { vendors, merges, review }
export function dedupe(rows, recordedPairs = {}, useClaude = true) {
  const { find, union } = uf(rows.length);
  const merges = [], review = [];
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    const a = rows[i].vendor_name, b = rows[j].vendor_name;
    if (!a || !b) continue;
    const v = judgePair(a, b, recordedPairs, useClaude);
    if (v.same) {
      if (find(i) !== find(j)) { union(i, j); merges.push({ a, b, rows: [rows[i]._row, rows[j]._row], how: v.how, score: v.score, reason: v.reason || "" }); }
    } else if (v.how === "review" || (v.how === "claude" && !v.same && v.confidence < 0.8)) {
      review.push({ a, b, rows: [rows[i]._row, rows[j]._row], how: v.how, score: v.score, reason: v.reason || "" });
    }
  }
  const groups = new Map();
  rows.forEach((r, i) => { const k = find(i); (groups.get(k) || groups.set(k, []).get(k)).push(r); });
  const vendors = [...groups.values()].map(g => {
    const names = g.map(r => r.vendor_name).filter(Boolean);
    const display = names.slice().sort((x, y) => y.length - x.length)[0];
    return {
      vendor_name: display,
      aliases: [...new Set(names.filter(n => n !== display))],
      source_rows: g.map(r => r._row),
      description: g.map(r => r.description).filter(Boolean).sort((x, y) => y.length - x.length)[0] || "",
      owner: firstVal(g.map(r => r.owner)),
      contract_end: latest(g.map(r => r.contract_end)),
      contract_note: firstVal(g.map(r => r.contract_note)),
      annual_spend: Math.max(...g.map(r => r.annual_spend ?? -1)) >= 0 ? Math.max(...g.map(r => r.annual_spend ?? -1)) : null,
      soc_report_date: latest(g.map(r => r.soc_report_date)),
      last_review: latest(g.map(r => r.last_review)),
      critical_flag: g.some(r => r.critical_flag === true) ? true : g.some(r => r.critical_flag === false) ? false : null,
      npi_access: g.some(r => r.npi_access === true) ? true : g.some(r => r.npi_access === false) ? false : null,
      customer_facing: g.some(r => r.customer_facing === true) ? true : g.some(r => r.customer_facing === false) ? false : null,
      notes: g.map(r => r.notes).filter(Boolean).join(" / "),
    };
  });
  return { vendors, merges, review };
}

// Match AP payees to inventory vendors. Unmatched payees with spend are shadow vendors.
export function reconcileAp(vendors, apRows, recordedPairs = {}, useClaude = true) {
  const payees = new Map();
  apRows.forEach(r => {
    if (!r.payee_name) return;
    const k = normName(r.payee_name);
    const p = payees.get(k) || { payee_name: r.payee_name, paid_12m: 0, last_payment: null, gl_desc: r.gl_desc || "", ap_rows: [] };
    p.paid_12m += r.paid_12m || 0;
    if (r.last_payment && (!p.last_payment || r.last_payment > p.last_payment)) p.last_payment = r.last_payment;
    p.ap_rows.push(r._row);
    payees.set(k, p);
  });
  const matched = new Map(); // vendor index -> payee
  const shadows = [], apReview = [];
  for (const p of payees.values()) {
    let hit = -1, how = "", rev = null;
    for (let i = 0; i < vendors.length && hit < 0; i++) {
      const names = [vendors[i].vendor_name, ...vendors[i].aliases];
      for (const n of names) {
        const v = judgePair(p.payee_name, n, recordedPairs, useClaude);
        if (v.same) { hit = i; how = v.how; break; }
        if (v.how === "review" && !rev) rev = { a: p.payee_name, b: n, score: v.score };
      }
    }
    if (hit >= 0) {
      const prev = matched.get(hit);
      matched.set(hit, prev ? { ...prev, paid_12m: prev.paid_12m + p.paid_12m, last_payment: [prev.last_payment, p.last_payment].filter(Boolean).sort().at(-1) } : { ...p, how });
    } else {
      shadows.push(p);
      if (rev) apReview.push(rev);
    }
  }
  vendors.forEach((v, i) => {
    const m = matched.get(i);
    v.paid_12m = m ? m.paid_12m : 0;
    v.last_payment = m ? m.last_payment : null;
    v.ap_match = m ? m.how : null;
  });
  return { shadows, apReview };
}
