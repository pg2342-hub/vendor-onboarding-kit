import { addMonths, daysBetween } from "./normalize.js";
import { POLICY } from "./tier.js";

// Severity: block (fix before go-live), fix (fix in the first 30 days), note.
export function vendorGaps(v, asOf, policy = POLICY) {
  const g = [];
  const add = (code, severity, detail) => g.push({ vendor: v.vendor_name, tier: v.tier, code, severity, detail });
  const top = v.tier === "critical" || v.tier === "high";
  if (!v.owner) add("no_owner", top ? "block" : "fix", "No business owner named");
  if (!v.category) add("unclassified", top ? "block" : "fix", "Service type unknown");
  if (!v.contract_end) add("contract_date_missing", top ? "fix" : "note", v.contract_note ? `Contract end not usable ("${v.contract_note}")` : "No contract end date");
  else if (v.contract_end < asOf) add("contract_expired", top ? "block" : "fix", `Contract ended ${v.contract_end}`);
  else if (daysBetween(asOf, v.contract_end) <= 90) add("contract_expiring", "fix", `Contract ends ${v.contract_end}, within 90 days`);
  if (policy.soc_required.includes(v.tier)) {
    if (!v.soc_report_date) add("soc_missing", v.tier === "critical" ? "block" : "fix", "No SOC report on file");
    else if (addMonths(v.soc_report_date, policy.soc_max_age_months) < asOf) add("soc_stale", "fix", `SOC report dated ${v.soc_report_date}, over ${policy.soc_max_age_months} months old`);
  }
  const months = policy.cadence_months[v.tier];
  if (!v.last_review) add("never_reviewed", top ? "block" : "fix", "No review on record");
  else if (addMonths(v.last_review, months) < asOf) add("review_overdue", top ? "fix" : "note", `Last review ${v.last_review}; ${v.tier} vendors are reviewed every ${months} months`);
  if (v.disagreement) add("tier_disagreement", "fix", v.disagreement);
  if (v.npi_access === null && v.npi_effective) add("npi_unconfirmed", "fix", "Customer data access not recorded; assumed yes from the service type");
  if (v.paid_12m === 0 && v.contract_end && v.contract_end < asOf) add("retire_candidate", "note", "No payments in the AP file and contract ended; candidate to offboard");
  return g;
}

export function shadowGaps(s) {
  const sev = s.tier === "critical" || s.tier === "high" ? "block" : s.paid_12m >= POLICY.moderate_spend ? "fix" : "note";
  return [{ vendor: s.vendor_name, tier: s.tier, code: "shadow_vendor", severity: sev, detail: `Paid $${Math.round(s.paid_12m).toLocaleString("en-US")} in the AP file but not in the vendor inventory` }];
}
