// Turning messy spreadsheet values into clean ones: names, dates, money, yes/no.

const SUFFIXES = /\b(incorporated|inc|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|plc|lp|llp|na|n\.a|holdings|group|the)\b\.?/g;

export function normName(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/\bd\/?b\/?a\b.*$/, "")       // "Acme dba Foo" -> "acme"
    .replace(/\(.*?\)/g, " ")
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(SUFFIXES, " ")
    .replace(/\band\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokens(s) {
  return new Set(normName(s).split(" ").filter(Boolean));
}

// Words that say little about which company it is.
const GENERIC = new Set(["technologies", "technology", "tech", "systems", "system", "business", "networks", "network", "software", "services", "service", "solutions", "financial", "finance", "group", "international", "payments", "labs", "company", "information", "national", "global", "usa", "us", "america", "partners", "data", "bank", "card", "cards"]);
const distinct = s => [...tokens(s)].filter(t => t.length > 1 && !GENERIC.has(t));

// 0..1. Exact distinctive-token match = 1. One name's distinctive words inside the
// other's ("Verafin" / "Nasdaq Verafin") = 0.75, still short of an automatic merge.
// Acronyms ("JHA" / "Jack Henry & Associates") = 0.7. Near-identical spelling counts too.
export function nameSimilarity(a, b) {
  const da = distinct(a), db = distinct(b);
  const na = normName(a), nb = normName(b);
  if (!na || !nb) return 0;
  let jac = 0;
  if (da.length && db.length) {
    const sb = new Set(db); const inter = da.filter(t => sb.has(t)).length;
    jac = inter / (new Set([...da, ...db]).size);
    const subset = inter > 0 && (inter === da.length || inter === db.length);
    if (jac === 1) return 1;
    if (subset) jac = Math.max(jac, 0.75);
  }
  const acro = s => s.split(" ").map(w => w[0]).join("");
  const isAcro = (na.length >= 2 && !na.includes(" ") && na === acro(nb)) || (nb.length >= 2 && !nb.includes(" ") && nb === acro(na));
  const ed = na.length >= 5 && nb.length >= 5 ? editRatio(na, nb) : 0;
  return Math.max(jac, isAcro ? 0.7 : 0, ed >= 0.8 ? ed : 0);
}

function editRatio(a, b) {
  if (!a || !b) return 0;
  if (Math.abs(a.length - b.length) > 3) return 0;
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return 1 - d[m][n] / Math.max(m, n);
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = n => String(n).padStart(2, "0");
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const iso = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= lastDay(y, m)) ? `${y}-${pad(m)}-${pad(d)}` : null;

// Returns { value: "YYYY-MM-DD" | null, note } so the caller can tell blank from unreadable.
export function parseDate(raw) {
  const s = String(raw || "").trim();
  if (!s) return { value: null, note: "blank" };
  if (/^(n\/?a|none|tbd|unknown|-+|see notes?|pending|evergreen|auto[- ]?renew(al)?)$/i.test(s)) return { value: null, note: s.toLowerCase() };
  let m;
  const ok = (value, note = "") => value ? { value, note } : { value: null, note: "unreadable: " + s };
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return ok(iso(+m[1], +m[2], +m[3]));
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/))) {
    let y = +m[3]; if (y < 100) y += 2000;
    if (+m[1] > 12 && +m[2] <= 12) return ok(iso(y, +m[2], +m[1]), "day first");
    return ok(iso(y, +m[1], +m[2]));
  }
  if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/)) && MONTHS[m[1].slice(0, 3).toLowerCase()])
    return ok(iso(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]));
  if ((m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{4})$/)) && MONTHS[m[1].slice(0, 3).toLowerCase()]) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
    return { value: iso(+m[2], mo, lastDay(+m[2], mo)), note: "month only, used month end" };
  }
  if ((m = s.match(/^q([1-4])\s*'?(\d{2,4})$/i))) {
    let y = +m[2]; if (y < 100) y += 2000;
    const mo = +m[1] * 3;
    return { value: iso(y, mo, lastDay(y, mo)), note: "quarter only, used quarter end" };
  }
  if ((m = s.match(/^(\d{5})(\.0+)?$/))) {           // Excel serial date
    const d = new Date(Date.UTC(1899, 11, 30) + (+m[1]) * 86400000);
    return { value: d.toISOString().slice(0, 10), note: "excel serial" };
  }
  if ((m = s.match(/^(\d{4})$/))) return { value: iso(+m[1], 12, 31), note: "year only, used year end" };
  return { value: null, note: "unreadable: " + s };
}

export function parseMoney(raw) {
  const s = String(raw || "").trim().toLowerCase().replace(/[$,\s]/g, "").replace(/usd/, "");
  if (!s || /^(n\/?a|tbd|unknown|-+|varies)$/.test(s)) return null;
  const m = s.match(/^(-?\d+(?:\.\d+)?)(k|m|mm)?$/);
  if (!m) return null;
  const mult = m[2] === "k" ? 1e3 : m[2] ? 1e6 : 1;
  return Math.round(+m[1] * mult);
}

export function parseYesNo(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return null;
  if (/^(y|yes|true|x|1|critical|crit)$/.test(s)) return true;
  if (/^(n|no|false|0|non-?critical)$/.test(s)) return false;
  return null;
}

export function daysBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

export function addMonths(isoDate, months) {
  const d = new Date(isoDate + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}
