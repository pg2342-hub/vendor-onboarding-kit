import { CATEGORIES, TIERS } from "./taxonomy.js";

// Criticality tiers, following my reading of the 2023 Interagency Guidance on
// Third-Party Relationships (it sets no tiers itself): more oversight for relationships that support critical
// activities, touch customer information, or reach customers directly.
// The bank's own policy can change every threshold here (see workspace.yaml).
export const POLICY = {
  high_spend: 500000,
  moderate_spend: 50000,
  cadence_months: { critical: 12, high: 12, moderate: 24, low: 36 },
  soc_max_age_months: 12,
  soc_required: ["critical", "high"],
  questionnaires: {
    critical: ["Full due diligence", "Information security", "Business continuity and resilience", "Financial condition"],
    high: ["Information security", "Business continuity and resilience"],
    moderate: ["Standard vendor questionnaire"],
    low: ["Light intake form"],
  },
  fintech_extra: ["Fintech partner program: BSA/AML, complaints, marketing review, reconciliation"],
  documents: {
    critical: ["Signed contract", "SOC 2 Type II (or SOC 1 for processing)", "BCP/DR test results", "Financial statements", "Insurance certificate", "Subcontractor list"],
    high: ["Signed contract", "SOC 2 Type II", "BCP/DR summary", "Insurance certificate"],
    moderate: ["Signed contract", "Security summary or SOC report"],
    low: ["Signed contract or invoice terms"],
  },
};

const rank = t => TIERS.indexOf(t);
const higher = (a, b) => (rank(a) <= rank(b) ? a : b);

export function assignTier(v, policy = POLICY) {
  const cat = v.category ? CATEGORIES[v.category] : null;
  const reasons = [];
  let tier = "low", deciding = null;
  const raise = (to, why) => { if (rank(to) < rank(tier)) { tier = to; deciding = why; } reasons.push(why); };
  if (cat) { tier = cat.base; deciding = `${cat.label} starts at ${tier}`; reasons.push(deciding); }
  else { tier = "high"; deciding = "service unknown, held at high until classified"; reasons.push(deciding); }
  const npi = v.npi_access ?? (cat ? cat.npi : null);
  const cust = v.customer_facing ?? (cat ? cat.customer : null);
  if (npi && cust) raise("high", "handles customer data and faces customers");
  else if (npi) raise("high", v.npi_access === true ? "file says it handles customer data" : "this kind of vendor usually handles customer data");
  const spend = Math.max(v.annual_spend ?? 0, v.paid_12m ?? 0);
  if (spend >= policy.high_spend) raise("high", `spend $${(spend / 1000).toFixed(0)}K is over the $${policy.high_spend / 1000}K line`);
  else if (spend >= policy.moderate_spend) raise("moderate", `spend $${(spend / 1000).toFixed(0)}K is over the $${policy.moderate_spend / 1000}K line`);
  let disagreement = null;
  if (v.critical_flag === true && tier !== "critical") {
    disagreement = `old file marks it critical; rules say ${tier}. Kept critical until the owner confirms.`;
    tier = "critical"; deciding = "marked critical in the old file"; reasons.push(deciding);
  } else if (v.critical_flag === false && tier === "critical") {
    disagreement = "old file marks it not critical; rules say critical. Confirm with the owner.";
  }
  return { tier, reasons, reason: deciding, disagreement, npi_effective: npi, customer_effective: cust };
}
