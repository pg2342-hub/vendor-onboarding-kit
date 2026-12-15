// The Claude steps of an onboarding: the parts rules can't settle.
//   1. column headers the synonym table doesn't know
//   2. name pairs that might be the same company ("JHA" / "Jack Henry & Associates", "FIS" / "Fiserv")
//   3. what service each vendor provides, from its name, description and GL account
// Answers are recorded to data/claude/, so the kit itself stays deterministic and the
// demo page needs no key. Run 3 times; recorded.json keeps the majority answer.
//
//   ANTHROPIC_API_KEY=... node scripts/claude_assist.mjs --runs 3 [--inventory f --ap f]
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { openQuestions } from "../src/pipeline.js";
import { FIELDS } from "../src/headers.js";
import { CATEGORIES, CATEGORY_IDS } from "../src/taxonomy.js";
import { normName } from "../src/normalize.js";
import { pairKey } from "../src/entities.js";

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const RUNS = +arg("runs", 3);
const INV = arg("inventory", "samples/vendor_inventory.csv");
const AP = arg("ap", "samples/ap_vendor_master.csv");
const OUT = arg("out", "data/claude");
const MODEL = "claude-opus-5-5";
const PRICE = { in: 4, out: 20, cacheRead: 0.2, cacheWrite: 5 }; // $ per million tokens

const client = new Anthropic();

const SYSTEM = `You help a bank's third-party risk team load its vendor inventory into a new risk management platform.
You answer narrow questions about messy spreadsheet data. Be literal and conservative:
- When you are not sure, say so with a low confidence. A person reviews anything uncertain.
- Never invent facts about a vendor. Use what is widely known about the company and the text given.
- Two names are the same company only if they are the same legal entity, a rename, or one is the parent brand
  everyone uses for it (for example a dba or an acronym). Separate companies that share a word, a founder,
  or a former parent are different.

Inventory fields: ${Object.keys(FIELDS.inventory).join(", ")}.
AP (accounts payable) fields: ${Object.keys(FIELDS.ap).join(", ")}.

Service categories (id: label):
${CATEGORY_IDS.map(id => `- ${id}: ${CATEGORIES[id].label}`).join("\n")}
Pick the category for the service the bank buys from this vendor, not the vendor's whole business.
"fintech_partner" means a fintech running a customer program on the bank's charter (BaaS, program managers, embedded banking),
or middleware that runs those programs.`;

const HeaderAnswer = z.object({ answers: z.array(z.object({ kind: z.enum(["inventory", "ap"]), header: z.string(), field: z.string().nullable(), confidence: z.number(), reason: z.string() })) });
const PairAnswer = z.object({ answers: z.array(z.object({ id: z.number().int(), same: z.boolean(), confidence: z.number(), reason: z.string() })) });
const AliasAnswer = z.object({ groups: z.array(z.object({ ids: z.array(z.number().int()), confidence: z.number(), reason: z.string() })) });
const ClassAnswer = z.object({ answers: z.array(z.object({ id: z.number().int(), category: z.enum(CATEGORY_IDS), confidence: z.number(), reason: z.string() })) });

const usageLog = [];
async function ask(task, user, schema) {
  const t0 = Date.now();
  const res = await client.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "high", format: zodOutputFormat(schema) },
    system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: user }],
  });
  const u = res.usage;
  const cost = ((u.input_tokens * PRICE.in) + (u.output_tokens * PRICE.out) + ((u.cache_read_input_tokens || 0) * PRICE.cacheRead) + ((u.cache_creation_input_tokens || 0) * PRICE.cacheWrite)) / 1e6;
  usageLog.push({ task, ms: Date.now() - t0, input: u.input_tokens, output: u.output_tokens, cache_read: u.cache_read_input_tokens || 0, cache_write: u.cache_creation_input_tokens || 0, cost: +cost.toFixed(4), stop: res.stop_reason });
  if (res.stop_reason === "refusal" || !res.parsed_output) {
    console.warn(`${task}: no usable answer (${res.stop_reason}); those items stay in the review queue`);
    return { answers: [] };
  }
  return res.parsed_output;
}

const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function oneRun(n) {
  const inv = readFileSync(INV, "utf8"), ap = readFileSync(AP, "utf8");
  const q0 = openQuestions(inv, ap, {});
  const headers = {};
  if (q0.unmappedHeaders.length) {
    const r = await ask("headers", `Map each column to one field of its file kind, or null if it fits none. Columns with sample values:\n${JSON.stringify(q0.unmappedHeaders, null, 1)}`, HeaderAnswer);
    r.answers.forEach(a => {
      const ok = a.field === null || (FIELDS[a.kind] && FIELDS[a.kind][a.field]);
      headers[`${a.kind}::${a.header}`] = { field: ok ? a.field : null, confidence: a.confidence, reason: a.reason };
    });
  }
  const q = openQuestions(inv, ap, { headers });
  const desc = new Map(q.vendors.map(v => [normName(v.vendor_name), v.description || v.gl_desc || ""]));
  const pairs = {};
  for (const part of chunk(q.pairs, 60)) {
    const items = part.map((p, i) => ({ id: i, a: p.a, a_context: desc.get(normName(p.a)) || "", b: p.b, b_context: desc.get(normName(p.b)) || "" }));
    const r = await ask("pairs", `For each pair, are these the same company (same vendor record)? Context is the service description or GL account when known.\n${JSON.stringify(items, null, 1)}`, PairAnswer);
    r.answers.forEach(a => { const p = part[a.id]; if (p) pairs[pairKey(p.a, p.b)] = { same: a.same, confidence: a.confidence, reason: a.reason }; });
  }
  // Aliases with no shared words (a rename, an acronym, a brand vs its legal name) never reach the
  // pair list above, so Claude also reads the whole name list once and groups names for the same company.
  const names = [...new Set([...q.vendors.map(v => v.vendor_name), ...q.pairs.flatMap(p => [p.a, p.b])])];
  const ra = await ask("aliases", `Here is every vendor and payee name from the bank's inventory and AP files. Group names that refer to the same company (rename, acronym, brand vs legal name, parent brand used for it). Leave out names with no other match. Return groups of ids.\n${JSON.stringify(names.map((n, i) => ({ id: i, name: n, context: desc.get(normName(n)) || "" })), null, 1)}`, AliasAnswer);
  ra.groups.forEach(g => {
    const members = [...new Set(g.ids.filter(i => names[i]).map(i => names[i]))];
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
      const k = pairKey(members[i], members[j]);
      if (normName(members[i]) !== normName(members[j]) && !pairs[k]) pairs[k] = { same: true, confidence: g.confidence, reason: g.reason, via: "alias list" };
    }
  });
  const classifications = {};
  for (const part of chunk(q.vendors, 40)) {
    const items = part.map((v, i) => ({ id: i, vendor: v.vendor_name, description: v.description || "", gl_account: v.gl_desc || "" }));
    const r = await ask("classify", `Classify the service each vendor provides to the bank. Descriptions are often vague or blank; use what is widely known about the company.\n${JSON.stringify(items, null, 1)}`, ClassAnswer);
    r.answers.forEach(a => { const v = part[a.id]; if (v) classifications[normName(v.vendor_name)] = { category: a.category, confidence: a.confidence, reason: a.reason }; });
  }
  return { run: n, model: MODEL, headers, pairs, classifications };
}

function majority(runs) {
  const out = { headers: {}, pairs: {}, classifications: {} }, agree = {};
  for (const kind of Object.keys(out)) {
    const keys = new Set(runs.flatMap(r => Object.keys(r[kind])));
    let unanimous = 0;
    for (const k of keys) {
      const answers = runs.map(r => r[kind][k] || (kind === "pairs" ? { same: false, confidence: 0.5, reason: "not grouped in this run" } : null)).filter(Boolean);
      const vote = a => (kind === "pairs" ? String(a.same) : kind === "headers" ? String(a.field) : a.category);
      const counts = {}; answers.forEach(a => (counts[vote(a)] = (counts[vote(a)] || 0) + 1));
      const [win, c] = Object.entries(counts).sort((x, y) => y[1] - x[1])[0];
      const chosen = answers.filter(a => vote(a) === win);
      out[kind][k] = { ...chosen[0], confidence: +(chosen.reduce((s, a) => s + a.confidence, 0) / chosen.length).toFixed(2), votes: `${c}/${runs.length}` };
      if (c === runs.length) unanimous++;
    }
    agree[kind] = { items: keys.size, unanimous };
  }
  return { out, agree };
}

mkdirSync(OUT, { recursive: true });
const runs = [];
for (let i = 1; i <= RUNS; i++) {
  const r = await oneRun(i);
  writeFileSync(`${OUT}/run${i}.json`, JSON.stringify(r, null, 1) + "\n");
  runs.push(r);
  console.log(`run ${i}: ${Object.keys(r.headers).length} headers, ${Object.keys(r.pairs).length} pairs, ${Object.keys(r.classifications).length} vendors`);
}
const { out, agree } = majority(runs);
const cost = usageLog.reduce((s, u) => s + u.cost, 0);
writeFileSync(`${OUT}/recorded.json`, JSON.stringify({ model: MODEL, runs: RUNS, recorded_on: new Date().toISOString().slice(0, 10), agreement: agree, ...out }, null, 1) + "\n");
writeFileSync(`${OUT}/usage.json`, JSON.stringify({ model: MODEL, total_cost_usd: +cost.toFixed(4), calls: usageLog }, null, 1) + "\n");
console.log(`done: ${usageLog.length} calls, $${cost.toFixed(3)}; agreement ${JSON.stringify(agree)}`);
