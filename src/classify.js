import { normName } from "./normalize.js";

// Keyword rules: only fire on clear words. Anything vague is left for Claude or a person.
const RULES = [
  ["insurance", /\b(insurance|broker of record|bond coverage|d&o)\b/],
  ["fintech_partner", /\b(baas|banking[- ]as[- ]a[- ]service|program manager|fintech partner|sponsor bank|embedded banking|fbo account|partner program)\b/],
  ["core_processing", /\b(core (banking|processing|system|platform)|core processor|general ledger and deposit|deposit and loan system)\b/],
  ["digital_banking", /\b(online banking|mobile banking|digital banking|internet banking|bill pay)\b/],
  ["card_processing", /\b(card (issuing|issuer|processing|processor)|debit card|credit card|card network|interchange)\b/],
  ["payments", /\b(ach|wire(s| transfer)?|payment processing|real[- ]time payments|rtp|fednow|remittance processing)\b/],
  ["kyc_aml_fraud", /\b(kyc|aml|bsa|anti[- ]money|fraud|sanctions|ofac|identity verification)\b/],
  ["cybersecurity", /\b(cyber|security operations|soc monitoring|siem|endpoint|penetration test|pen test|firewall|vulnerability|mdr|edr)\b/],
  ["cloud_hosting", /\b(cloud|hosting|data center|colocation|iaas|aws|azure)\b/],
  ["lending", /\b(loan origination|loan servicing|mortgage|lending platform|underwriting|los(?! angeles))\b/],
  ["collections", /\b(collections?|debt recovery|recovery agency)\b/],
  ["print_mail", /\b(statement (printing|rendering)|print and mail|mail house|notices printing)\b/],
  ["atm_branch_tech", /\b(atm|itm|teller|check (imaging|scanning|processing)|branch equipment|cash recycler)\b/],
  ["data_analytics", /\b(analytics|data warehouse|reporting platform|business intelligence|bi tool|profitability)\b/],
  ["hr_payroll", /\b(payroll|benefits|hris|401k|recruiting|background check)\b/],
  ["telecom_network", /\b(telecom|internet circuit|isp|phone service|voip|network services|mpls|sd-wan)\b/],
  ["professional_services", /\b(audit|legal|law firm|attorney|consulting|advisory|accounting firm|cpa|examination prep)\b/],
  ["marketing", /\b(marketing|advertising|agency|branding|creative|social media|seo)\b/],
  ["courier_armored", /\b(courier|armored|cash transport)\b/],
  ["facilities", /\b(janitorial|cleaning|hvac|landscaping|maintenance|security guard|elevator|pest|facilities|snow removal)\b/],
  ["office_supplies", /\b(office supplies|toner|paper|coffee|water service|shredding|furniture|printing supplies)\b/],
  ["software", /\b(software|saas|subscription|license|platform)\b/],
];

export function ruleCategory(text) {
  const t = String(text || "").toLowerCase();
  for (const [cat, re] of RULES) if (re.test(t)) return cat;
  return null;
}

// recorded: { "<normalized vendor name>": { category, confidence, reason } } from Claude runs.
export function classify(vendor, recorded = {}, useClaude = true) {
  const text = [vendor.vendor_name, vendor.description, vendor.gl_desc].filter(Boolean).join(" | ");
  const rule = ruleCategory(text);
  const c = useClaude ? recorded[normName(vendor.vendor_name)] : null;
  if (c && c.category && c.confidence >= 0.6) {
    return { category: c.category, how: "claude", reason: c.reason, rule, disagree: !!rule && rule !== c.category };
  }
  if (rule) return { category: rule, how: "rule", reason: "keyword match", rule, disagree: false };
  return { category: null, how: "none", reason: "no clear keyword; needs Claude or a person", rule: null, disagree: false };
}
