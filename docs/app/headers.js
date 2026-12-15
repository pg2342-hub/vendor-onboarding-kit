// Map whatever column names a bank's export uses onto the kit's canonical fields.
// Known names map by rule; anything left over goes to Claude once per onboarding
// (scripts/claude_assist.mjs) and the answer is stored, so reruns stay deterministic.

export const FIELDS = {
  inventory: {
    vendor_name: ["vendor", "vendor name", "supplier", "supplier name", "third party", "third party name", "company", "name", "provider"],
    description: ["description", "service", "services", "service description", "svc description", "svc desc", "products services", "what they do", "scope"],
    owner: ["owner", "relationship owner", "business owner", "vendor owner", "relationship manager", "rel owner", "managed by"],
    contract_end: ["contract end", "contract end date", "contract exp", "contract expiration", "expiration", "expires", "renewal date", "term end", "contract exp date"],
    annual_spend: ["annual spend", "spend", "annual cost", "annual value", "contract value", "est annual spend", "yearly cost"],
    soc_report_date: ["soc report", "soc report date", "soc date", "soc rpt date", "soc 2 date", "soc1 soc2 date", "last soc"],
    last_review: ["last review", "last review date", "last assessed", "last due diligence", "dd date", "last dd", "reviewed"],
    critical_flag: ["critical", "critical y n", "critical vendor", "is critical", "criticality"],
    npi_access: ["npi", "access to npi", "npi access", "customer data", "handles customer data", "pii", "nonpublic personal information"],
    customer_facing: ["customer facing", "customer-facing", "consumer facing", "interacts with customers"],
    notes: ["notes", "comments", "remarks"],
  },
  ap: {
    payee_name: ["payee", "payee name", "vendor name", "vendor", "remit to name", "supplier"],
    ap_vendor_id: ["vendor id", "vendor number", "vendor no", "ap vendor id", "supplier id"],
    paid_12m: ["ytd paid", "paid ytd", "amount paid", "total paid", "paid 12m", "trailing 12m paid", "ttm paid"],
    last_payment: ["last payment", "last payment date", "last pmt dt", "last paid", "last check date"],
    gl_account: ["gl account", "gl acct", "gl", "expense account"],
    gl_desc: ["gl description", "gl desc", "account description", "expense category"],
  },
};

export const normHeader = h => String(h).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function overlap(a, b) {
  const ta = new Set(a.split(" ")), tb = new Set(b.split(" "));
  let i = 0; ta.forEach(t => tb.has(t) && i++);
  return i / Math.max(ta.size, tb.size);
}

// Returns [{ header, field|null, how: "rule"|"rule-fuzzy"|"claude"|"unmapped", score }]
export function mapHeaders(headers, kind, recorded = {}) {
  const fields = FIELDS[kind];
  const used = new Set();
  const out = headers.map(h => ({ header: h, field: null, how: "unmapped", score: 0 }));
  // exact synonym matches first
  out.forEach(o => {
    const n = normHeader(o.header);
    for (const [f, syns] of Object.entries(fields)) {
      if (!used.has(f) && (n === f.replace(/_/g, " ") || syns.includes(n))) { o.field = f; o.how = "rule"; o.score = 1; used.add(f); break; }
    }
  });
  // then fuzzy token overlap
  out.filter(o => !o.field).forEach(o => {
    const n = normHeader(o.header);
    let best = null, bs = 0;
    for (const [f, syns] of Object.entries(fields)) {
      if (used.has(f)) continue;
      for (const s of syns) { const sc = overlap(n, s); if (sc > bs) { bs = sc; best = f; } }
    }
    if (best && bs >= 0.66) { o.field = best; o.how = "rule-fuzzy"; o.score = +bs.toFixed(2); used.add(best); }
  });
  // then answers Claude gave for this exact header earlier
  out.filter(o => !o.field).forEach(o => {
    const r = recorded[`${kind}::${o.header}`];
    if (r && r.field && fields[r.field] && !used.has(r.field)) { o.field = r.field; o.how = "claude"; o.score = r.confidence ?? null; used.add(r.field); }
    else if (r && r.field === null) { o.how = "ignored"; }
  });
  return out;
}

export function applyMapping(records, mapping) {
  return records.map((r, idx) => {
    const o = { _row: idx + 2 };
    mapping.forEach(m => { if (m.field) o[m.field] = r[m.header]; });
    return o;
  });
}
