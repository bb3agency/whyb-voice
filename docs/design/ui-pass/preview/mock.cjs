// The stand-in API. Same request and scenario, same answer. Usage: node mock.cjs <port>
const http = require("http");
const { spec, gen } = require("./generate.cjs");
const { answer, emptied, KEEP_WHEN_EMPTY, ids } = require("./data.cjs");
const PORT = Number(process.argv.at(-1)) || 8071;
const routes = Object.entries(spec.paths).map(([p, ops]) => ({ re: new RegExp("^" + p.replace(/\{[^}]+\}/g, "[^/]+") + "$"), p, ops }))
  .sort((a, b) => (a.p.match(/\{/g) || []).length - (b.p.match(/\{/g) || []).length);
// Works in every scenario, else the screens never open and nothing of them is recorded.
const ALWAYS = /^\/v1\/(me|admin\/me|auth\/)/;
// Not retryable, so the app shows its error at once instead of trying three more times.
const problem = (status, title) => JSON.stringify({ type: "https://example.com/problems/sample", title, status, detail: title + ".", kind: status === 404 ? "not_found" : "internal", retryable: false, remediation: "Try again in a minute.", trace_id: "sample-trace" });

// Questions the app asks with POST because the words must not be in an address. They change nothing.
const READS = /^\/v1\/(leads\/(search|facets)|find|dnc\/check|compliance\/messaging-consent\/lookup|ops\/dnc\/global\/find)$/;
// "+saves" after a scenario ("paying+saves") lets every write succeed with a made-up answer, to see a screen after a save.
// Nothing is kept: the next read answers as before.
function handle(method, url, asked, sent) {
  const saves = asked.endsWith("+saves"), scenario = asked.replace(/\+saves$/, "");
  const op = routes.find((x) => x.re.test(url.pathname) && x.ops[method.toLowerCase()]);
  if (!op) return { status: 404, body: problem(404, "Not found") };
  if (scenario === "broken" && !ALWAYS.test(url.pathname)) return { status: 500, body: problem(500, "We could not load this") };
  if (scenario === "signedout" && /^\/v1\/(me|admin\/me|auth\/(client|admin)\/(session|accounts))$/.test(url.pathname)) return { status: 401, body: problem(401, "You are not signed in").replace('"internal"', '"auth"') };
  // Only the operator's visit to a client is granted: without it no view-as screen opens.
  if (method === "POST" && /impersonation-grants(\/renew)?$/.test(url.pathname)) return { status: 201, body: JSON.stringify({ grant: "sample-grant", renew: "sample-renew", expires_at: "2026-12-14T07:00:00Z", slug: "sri-clinic" }) };
  // Opening "New campaign" makes a draft at once; the sample draft is always the same one.
  if (method === "POST" && url.pathname === "/v1/campaigns" && scenario !== "broken") return { status: 201, body: JSON.stringify({ ...gen({ $ref: "#/components/schemas/CreateCampaignOut" }, { scenario, path: url.pathname }), id: ids.draftCampaignId, campaign_id: ids.draftCampaignId }) };
  if (method === "POST" && READS.test(url.pathname)) {
    const ctx = { scenario, path: url.pathname }, schema = op.ops.post.responses["200"].content["application/json"].schema;
    for (const k of ["limit", "offset", "status", "columns"]) if (sent && sent[k] != null) url.searchParams.set(k, String(sent[k]));
    let body = gen(schema, ctx); if (url.pathname === "/v1/leads/search") body = answer(new URL("/v1/leads" + url.search, url), body, ctx);
    return { status: 200, body: JSON.stringify(scenario === "empty" ? emptied(body) : body) };
  }
  if (method !== "GET" && saves) {
    const answers = op.ops[method.toLowerCase()].responses, code = Object.keys(answers).find((c) => c.startsWith("2")) || "204";
    const schema = answers[code].content?.["application/json"]?.schema, ctx = { scenario, path: url.pathname };
    if (!schema) return { status: 204 };
    // `answer` knows whole answers by address, for reads; a create on the same address has another shape.
    let body = gen(schema, ctx); try { body = answer(url, body, ctx); } catch { /* the made-up one stands */ }
    return { status: Number(code), body: JSON.stringify(body) };
  }
  if (method !== "GET") return { status: 409, body: problem(409, "The sample API saves nothing") };
  const r = op.ops.get.responses, code = Object.keys(r).find((c) => c.startsWith("2")) || "200";
  const ctx = { scenario, path: url.pathname };
  const schema = r[code].content?.["application/json"]?.schema;
  let body = schema ? answer(url, gen(schema, ctx), ctx) : null;
  if (scenario === "empty" && !KEEP_WHEN_EMPTY.test(url.pathname)) body = emptied(body);
  return { status: Number(code), body: JSON.stringify(body) };
}
module.exports = { handle, READS };
if (require.main === module) http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const head = { "x-sample-api": "1", "access-control-expose-headers": "x-sample-api", "access-control-allow-origin": req.headers.origin || "*", "access-control-allow-credentials": "true", "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS", "access-control-allow-headers": req.headers["access-control-request-headers"] || "*", "access-control-max-age": "600", vary: "origin" };
  if (req.method === "OPTIONS") { res.writeHead(204, head); return res.end(); }
  if ((req.headers.accept || "").includes("text/event-stream")) {
    res.writeHead(200, { ...head, "content-type": "text/event-stream", "cache-control": "no-cache" }); res.write(": open\n\n");
    const t = setInterval(() => res.write(": ping\n\n"), 15000); req.on("close", () => clearInterval(t)); return;
  }
  const parts = []; for await (const c of req) parts.push(c);
  let out, sent; try { sent = JSON.parse(Buffer.concat(parts).toString() || "null"); } catch { sent = null; }
  try { out = handle(req.method, url, String(req.headers["x-ui-scenario"] || url.searchParams.get("ui-scenario") || "paying"), sent); } catch (e) { console.error("FAILED", req.url, e); out = { status: 500, body: problem(500, "The sample API itself failed") }; }
  res.writeHead(out.status, { ...head, "content-type": out.status < 400 ? "application/json" : "application/problem+json" });
  res.end(out.status === 204 ? undefined : out.body);
}).listen(PORT, () => console.log("sample API on", PORT));
