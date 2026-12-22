// Turns a schema of openapi.json into one deterministic answer.
// Order of authority: HAND (data.cjs) over FIXTURE (fixtures.json) over the word lists below.
const spec = require("../../../../apps/web/src/lib/api/openapi.json");
const S = spec.components.schemas;
const NOW = Date.parse("2026-12-14T06:00:00Z"); // Monday 11:30 IST. record.mjs fixes the page to the same instant.
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0; return h; };
const ago = (hours) => new Date(NOW - hours * 36e5).toISOString().replace(".000Z", "Z");
const ahead = (hours) => ago(-hours);
const uuid = (kind, i) => `0190a1b2-c3d4-7e5f-8a9b-${String(hash(kind) % 1e6).padStart(6, "0")}${String(i).padStart(6, "0")}`;
const nameOf = (ref) => ref.split("/").pop();
const say = (n) => { const t = n.replace(/_/g, " ").trim(); return t.charAt(0).toUpperCase() + t.slice(1); };
const pick = (list, i) => list[((i % list.length) + list.length) % list.length];

const PEOPLE = ["Anjali Reddy", "Suresh Babu", "Priya Nair", "Venkat Rao", "Fatima Begum", "Karthik Varma", "Sunitha Devi", "Ramesh Chowdary", "Deepa Krishnan", "Imran Shaik", "Padma Latha", "Arjun Naidu"];
const STAFF = ["Dr. Meera Rao", "Kiran Kumar", "Swathi Prasad"];
const AGENTS = ["Asha", "Ravi", "Lakshmi"];
const CLIENTS = ["Sri Clinic", "Godavari Motors", "Vidya Degree College", "Amaravati Homes", "Kaveri Dental Care"];
const phone = (i) => `+9190000000${String(10 + (i % 90))}`;
const line = (i) => `+9180000000${String(10 + (i % 90))}`;
const money = (path, i) => { const h = hash(path + i); return `${(h % 4800) + 120}.${String((h >>> 8) % 100).padStart(2, "0")}`; };

// Optional things that mean trouble, an ending or a refusal are absent unless data.cjs sets them.
const QUIET = /error|fail|block|refus|reject|unavailable|archived|revoked|cancel|dismiss|paused|withdrawn|superseded|disabled|halt|shed|not_offered|not_placed|erased|closed|retired|undone|expired|locked|declin|residual|ended|escalat|silent|withheld|caveat|quiet|overdraft|problem|postmortem|cleared_at|deactivated/;
const SENTENCES = {
  summary: ["Booked a dental check-up for Saturday morning.", "Asked about the fee for a root canal and wants it on WhatsApp.", "Moved the eye test from Tuesday to Thursday.", "Wants a call back after 5 pm about a health package.", "Said the report has not reached them yet."],
  title: ["Saturday appointments", "Follow up after the visit", "New patient welcome", "Health camp in January", "Report ready to collect"],
  message: ["Your appointment is on Saturday at 10:30 am.", "Your report is ready to collect.", "We tried to call you today."],
  description: ["Looks up a free slot in the clinic calendar.", "Sends the address on WhatsApp.", "Adds the caller to the follow-up list."],
  question: ["Do you work on Sundays?", "How much is a root canal?", "Is there parking at the clinic?", "Do you accept insurance?"],
  answer: ["Yes, from 9 am to 1 pm on Sundays.", "It starts at 3,500 rupees and depends on the tooth.", "Yes, behind the building.", "We accept cashless cover from most insurers."],
};
const WORDS = {
  language: "te-IN", lang: "te", language_name: "Telugu", role: "owner", plan_tier: "prepaid", realm: "client",
  engine: "pipecat", provider: "plivo", series: "standard", direction: "inbound", month: "2026-12", unit: "minutes", source: "website",
  sentiment: "positive", currency: "INR", voice_tier: "clear", clear_label: "Clear", studio_label: "Studio", clear_tier_label: "Clear", studio_tier_label: "Studio",
  vertical: "clinic", vertical_template: "clinic", business_type: "clinic", region: "Andhra Pradesh", city: "Guntur", locality: "Guntur", state_name: "Andhra Pradesh", state_code: "37",
  legal_name: "Sri Clinic Private Limited", legal_business_name: "Sri Clinic Private Limited", business_name: "Sri Clinic", organization_name: "Sri Clinic", tenant_name: "Sri Clinic", client: "Sri Clinic",
  slug: "sri-clinic", tenant_slug: "sri-clinic", client_slug: "sri-clinic", org_slug: "sri-clinic", org_name: "Sri Clinic",
  address: "12 Demo Street, Arundelpet, Guntur 522002", gstin: "37AAAAA0000A1Z5", etag: "v7", version: "7", filename: "price-list.pdf", content_type: "application/pdf", file_format: "mp3",
  time: "18:30", opens: "09:00", closes: "19:00", start: "09:00", end: "19:00", emotion: "calm", gender: "female", speed: "1.00", volume: "1.00", timezone: "Asia/Kolkata",
  model: "gemini-2.5-flash-lite", llm_model: "gemini-2.5-flash-lite", last_four: "4821", last4: "0012", sac: "998599", unit_type: "minutes", created_by: "Operator one", updated_by: "Operator one",
};

function text(schema, prop, i, s) {
  const n = prop.toLowerCase(), path = `${schema}.${prop}`;
  if (s.format === "uuid" || /(^|_)id$/.test(n)) {
    if (/agent/.test(n)) return uuid("agent", i % 3);
    if (/tenant|org/.test(n)) return uuid("tenant", 0);
    if (/call_id|last_call|first_call/.test(n)) return uuid("call", i);
    if (/lead_id/.test(n)) return uuid("lead", i);
    if (/campaign_id/.test(n)) return uuid("campaign", i);
    if (/line_id/.test(n)) return uuid("line", i);
    return uuid(n === "id" ? schema : n, i);
  }
  if (s.format === "date-time" || /_at$|^at$|_until$|_since$|^as_of$/.test(n)) {
    const later = /expires|until|next|ends|due|opens|respond|starts_at|effective|renew|release/.test(n);
    return (later ? ahead : ago)((hash(path) % 60) + 1 + i * 29);
  }
  if (s.format === "date" || /^(date|day)$|_(date|on|from|day)$/.test(n)) return (/(due|expire|effective|lapse)/.test(n) ? ahead : ago)(24 * ((hash(path) % 12) + i * 7)).slice(0, 10);
  if (/(^|_)(phone|e164|number|caller)(_e164)?$/.test(n)) return /caller|lead|phone/.test(n) ? phone(i) : line(i);
  if (/number_tail/.test(n)) return String(1010 + i);
  if (/email/.test(n)) return `${["owner", "kiran", "swathi"][i % 3]}@sri-clinic.example.com`;
  if (/(^|_)(url|link)$/.test(n)) return "https://example.com/sri-clinic";
  if (/href|(^|_)path$/.test(n)) return "/settings/business";
  if (n === "voice_tier") return i % 2 ? "studio" : "clear";
  if (Object.hasOwn(WORDS, n)) return WORDS[n];
  if (/pct|percent/.test(n)) return String((hash(path + i) % 60) + 12) + ".0";
  if (/inr|usd|amount|price|balance|cost|fee|credits|rate$|per_min/.test(n)) return /per_min|per_1k|per_m/.test(n) ? `${(hash(path) % 5) + 2}.50` : money(path, i);
  if (/minute|chars/.test(n)) return `${(hash(path + i) % 380) + 12}.0`;
  if (s.pattern && /\\d/.test(s.pattern)) return money(path, i);
  if (/agent_name|^agent$/.test(n)) return pick(AGENTS, i);
  if (/(lead|contact|caller)_name/.test(n)) return pick(PEOPLE, i);
  if (/(author|actor|assigned|owner|signatory|person|reviewer|recorded|requested|decided|covered|accepted).*(name|by)|_by$/.test(n)) return pick(STAFF, i);
  if (/(client|tenant)_name/.test(n)) return pick(CLIENTS, i);
  if (/campaign_name/.test(n)) return "January health camp";
  for (const [k, v] of Object.entries(SENTENCES)) if (n === k || n.endsWith("_" + k)) return pick(v, i + hash(schema));
  if (n === "name" || n === "label") return `${say(schema.replace(/^.*__|Out$|Item$/g, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase())} ${i + 1}`;
  // Anything else says which field it is, so a lost field is a lost, recognisable text.
  return i ? `${say(n)} ${i + 1}` : say(n);
}

const HAND = {}; // schema name -> (object, index, ctx) => object
const FIXTURE = {}; // schema name -> value | [values]
const stack = [];

function gen(s, schema, prop, i, ctx, depth) {
  if (!s) return null;
  if (s.$ref) {
    const name = nameOf(s.$ref);
    if (stack.filter((x) => x === name).length > 1 || depth > 9) return null;
    stack.push(name);
    try {
      let out;
      if (Object.hasOwn(FIXTURE, name)) { const f = FIXTURE[name]; out = structuredClone(Array.isArray(f) ? pick(f, i) : f); }
      const made = gen(S[name], name, prop, i, ctx, depth);
      if (out && made && typeof made === "object" && !Array.isArray(made)) out = { ...made, ...out }; else out = out ?? made;
      if (HAND[name] && out) out = HAND[name](out, i, ctx) ?? out;
      return out;
    } finally { stack.pop(); }
  }
  if (s.const !== undefined) return s.const;
  if (s.anyOf || s.oneOf) {
    const arms = s.anyOf || s.oneOf;
    const real = arms.filter((a) => a.type !== "null");
    if (real.length < arms.length && QUIET.test(prop)) return null;
    return gen(pick(real, i), schema, prop, i, ctx, depth);
  }
  if (s.allOf) return Object.assign({}, ...s.allOf.map((a) => gen(a, schema, prop, i, ctx, depth)));
  if (s.enum) return s.enum[0];
  const t = Array.isArray(s.type) ? s.type.find((x) => x !== "null") : s.type;
  if (t === "object" || s.properties) {
    const out = {};
    for (const [k, v] of Object.entries(s.properties || {})) {
      const en = v.enum || (v.$ref && S[nameOf(v.$ref)].enum);
      out[k] = en && depth > 0 ? pick(en, i) : gen(v, schema, k, i, ctx, depth + 1);
    }
    return out;
  }
  if (t === "array") {
    if (QUIET.test(prop) && depth > 0) return [];
    const en = s.items && (s.items.enum || (s.items.$ref && S[nameOf(s.items.$ref)].enum));
    if (en) return en.slice(0, 3);
    if (s.items && !s.items.$ref && s.items.type === "string") return [...new Set([0, 1].map((j) => text(schema, prop.replace(/s$/, ""), j, s.items)))];
    // As many as there are different ones: two voices, or the entries a fixture lists. A repeated id is not a state the app can meet.
    const of = s.items?.$ref && nameOf(s.items.$ref), props = of && S[of].properties;
    const most = of && Object.hasOwn(FIXTURE, of) && !HAND[of] ? (Array.isArray(FIXTURE[of]) ? FIXTURE[of].length : 1) : props && ("voice_tier" in props || (props.tier && "label" in props)) ? 2 : 3;
    return [0, 1, 2].slice(0, Math.min(most, depth > 4 ? 2 : 3)).map((j) => gen(s.items || {}, schema, prop, j, ctx, depth + 1));
  }
  if (t === "string") return text(schema, prop, i, s);
  if (t === "integer") {
    const h = hash(`${schema}.${prop}.${i}`);
    if (/hour/.test(prop)) return 9 + (h % 9);
    if (/weekday/.test(prop)) return i % 7;
    if (/timeout|ttl/.test(prop)) return 3600;
    if (/error|fail|unpriced|dead|overdue|blocked|missing/.test(prop)) return 0;
    if (/pct|score|percent/.test(prop)) return 55 + (h % 40);
    if (/version|position|step|rank|idx|index/.test(prop)) return i + 1;
    if (/offset/.test(prop)) return 0;
    if (/limit|^max_/.test(prop)) return 20;
    if (/_ms(_|$)/.test(prop)) return 600 + (h % 900);
    if (/(_s|seconds)(_|$)/.test(prop)) return 45 + (h % 200);
    if (/days/.test(prop)) return 7 + (h % 23);
    return 2 + (h % 38);
  }
  if (t === "number") return 1.5 + i;
  if (t === "boolean") return /enabled|active|live|verified|ready|(^|_)ok$|published|answers|accepted|has_|allowed|can_|configured|installed|available|offered|connected|complete|present|priced|listed|attested|announced|editable|testable|managed|recorded|eligible|removable|_set$|owner_present/.test(prop) && !/not_|unavail/.test(prop);
  return null;
}

module.exports = { spec, S, gen: (s, ctx) => gen(s, "Answer", "", 0, ctx, 0), HAND, FIXTURE, NOW, ago, ahead, uuid, pick, phone, line, hash, PEOPLE, STAFF, AGENTS, CLIENTS, money };
