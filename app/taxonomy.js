// Service categories and what each one implies before anything vendor-specific is known.
// base: the lowest tier a vendor in this category can get.
// npi: whether a vendor of this kind usually handles customer nonpublic personal information.
// customer: whether it usually touches the bank's customers directly.
export const CATEGORIES = {
  core_processing:      { label: "Core processing",               base: "critical", npi: true,  customer: false },
  digital_banking:      { label: "Online and mobile banking",     base: "critical", npi: true,  customer: true  },
  card_processing:      { label: "Card issuing and processing",   base: "critical", npi: true,  customer: true  },
  payments:             { label: "Payments, ACH and wires",       base: "critical", npi: true,  customer: false },
  fintech_partner:      { label: "Fintech partner program",       base: "critical", npi: true,  customer: true  },
  cloud_hosting:        { label: "Cloud and hosting",             base: "high",     npi: true,  customer: false },
  cybersecurity:        { label: "Cybersecurity",                 base: "high",     npi: true,  customer: false },
  kyc_aml_fraud:        { label: "KYC, AML and fraud",            base: "high",     npi: true,  customer: false },
  lending:              { label: "Loan origination and servicing",base: "high",     npi: true,  customer: true  },
  collections:          { label: "Collections",                   base: "high",     npi: true,  customer: true  },
  print_mail:           { label: "Statement printing and mail",   base: "high",     npi: true,  customer: true  },
  atm_branch_tech:      { label: "ATM, check and branch tech",    base: "high",     npi: true,  customer: true  },
  data_analytics:       { label: "Data and analytics",            base: "moderate", npi: false, customer: false },
  hr_payroll:           { label: "HR, payroll and benefits",      base: "moderate", npi: false, customer: false },
  software:             { label: "Business software",             base: "moderate", npi: false, customer: false },
  telecom_network:      { label: "Telecom and network",           base: "moderate", npi: false, customer: false },
  professional_services:{ label: "Audit, legal and consulting",   base: "moderate", npi: false, customer: false },
  marketing:            { label: "Marketing and agencies",        base: "moderate", npi: false, customer: true  },
  courier_armored:      { label: "Courier and armored car",       base: "moderate", npi: false, customer: false },
  insurance:            { label: "Insurance",                     base: "low",      npi: false, customer: false },
  facilities:           { label: "Facilities and maintenance",    base: "low",      npi: false, customer: false },
  office_supplies:      { label: "Office supplies and services",  base: "low",      npi: false, customer: false },
};

export const CATEGORY_IDS = Object.keys(CATEGORIES);
export const TIERS = ["critical", "high", "moderate", "low"];
export const TIER_LABEL = { critical: "Critical", high: "High", moderate: "Moderate", low: "Low" };
