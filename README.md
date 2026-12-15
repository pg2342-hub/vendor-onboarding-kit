# vendor-onboarding-kit

[![tests](https://github.com/pg2342-hub/vendor-onboarding-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/pg2342-hub/vendor-onboarding-kit/actions/workflows/ci.yml)

**Demo page: [pranavgudise.dev/vendor-onboarding-kit](https://pranavgudise.dev/vendor-onboarding-kit/)** (runs in your browser; try the sample or drop in your own CSVs)

The first week of putting a bank on a third-party risk platform is spent on its vendor list: a spreadsheet exported from an old tool, typed into by several people over several years, and an accounts payable file that never quite agrees with it. This kit takes both files and returns what the new platform needs on day one:

| Output | What it is |
|---|---|
| `import.csv` | One row per vendor: merged duplicates, service category, criticality tier with reasons, owner, dates, next review due, questionnaires |
| `workspace.yaml` | Tier definitions, review cadence, required documents and questionnaires, ready to edit to the bank's policy |
| `gaps.csv` | Everything that blocks go-live or needs fixing in the first 30 days: no owner, expired contracts, missing or stale SOC reports, overdue reviews, tier disagreements, vendors paid but missing from the inventory |
| `review_queue.csv` | Name pairs that might be the same company and need a person to confirm |
| `load.sql` | The same data as SQL inserts (SQLite / Postgres) |
| `checklist.md` | A three-week go-live checklist with the real counts filled in |

## How it works

1. **Columns.** Header names are mapped to canonical fields by a synonym table, then by fuzzy token match. Anything left is a question for Claude.
2. **Clean values.** Dates in a dozen formats (`3/31/26`, `Mar 2026`, `Q2 2026`, Excel serials, `Evergreen`), money (`$1.2M`, `120k`), yes/no (`X`, `TRUE`, `y`).
3. **Duplicates.** Rows merge automatically only on an exact or near-exact name. Pairs that might match (an acronym, a subsidiary name, a rename) go to a review queue, or are settled by a recorded Claude answer with confidence 0.8 or higher. Merged vendors keep the latest dates and any critical flag.
4. **AP reconciliation.** Payees in the AP file are matched to inventory vendors. Payees that are paid but missing from the inventory become shadow vendors; inventory vendors with no payments and an expired contract become retire candidates.
5. **Service category.** Keyword rules fire only on clear words. Vague rows (`see contract`, `Annual renewal - platform`) and AP-only payees are classified by Claude from the vendor name, description and GL account.
6. **Tiers.** Code, not the model, assigns the tier, following my reading of the 2023 Interagency Guidance on Third-Party Relationships (which sets no tiers itself): the category sets a floor, customer data raises it to high, an unknown service is held at high until classified, spend can raise it, and a critical flag in the old file is never silently dropped (it is kept and listed as a disagreement to confirm).
7. **Gaps and checklist.** Every rule is in `src/gaps.js` and `src/tier.js`, with thresholds in one `POLICY` object.

Claude is used only where rules cannot decide: unknown headers, possible aliases, and vague service descriptions. Its answers are recorded once per onboarding (`data/claude/recorded.json`, 3 independent runs, majority vote), so every rerun of the kit is deterministic and every answer can be read and overridden.

## Run it yourself

Node 20 or later. The kit itself has no dependencies.

```
node cli.js --inventory samples/vendor_inventory.csv --ap samples/ap_vendor_master.csv --as-of 2026-12-15 --out out
npm test
```

To ask Claude the open questions on your own files (needs `ANTHROPIC_API_KEY`; `npm install` first):

```
node scripts/claude_assist.mjs --inventory your_inventory.csv --ap your_ap.csv --runs 3
node cli.js --inventory your_inventory.csv --ap your_ap.csv
```

`node scripts/score.mjs` checks the output on the sample against what was seeded into it (`samples/truth.json`), with and without the Claude answers.

## Data

The sample files are synthetic, built by `scripts/make_sample.mjs`. Vendor names are real companies, used for realism only; every relationship, owner, date, amount and document status is invented, and the fintech partner programs are fictional. No real bank's data is in this repo.
