import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { hasKey } from "@/lib/lookup";

import { apiCalls, appProgram, type ApiCall } from "./apiCalls";
import { WEB_ROOT } from "./copyScan";

/**
 * EVERY REQUEST REACHES A ROUTE, AND EVERY ROUTE OF THE CONSOLES IS REACHED.
 *
 * `tests/web_api_paths_test.py` proves that a path spelled whole in the source is served,
 * whatever the method and whatever a helper adds to it. This proves the rest: the method and
 * the path together, through every hook and helper; that the body sends the fields the route
 * takes and all it requires; and, the other way round, that a route made for the consoles has
 * a caller, or a written reason why it has none.
 */

const SNAPSHOT = resolve(WEB_ROOT, "src/lib/api/openapi.json");

interface Schema {
  $ref?: string;
  properties?: Record<string, unknown>;
  required?: string[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  type?: string;
}
interface Operation {
  requestBody?: { content?: Record<string, { schema?: Schema }> };
}
const api = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, Schema> };
};

interface Route {
  method: string;
  path: string;
  segments: string[];
}
const ROUTES: Route[] = Object.entries(api.paths).flatMap(([path, operations]) =>
  Object.keys(operations).map((method) => ({ method: method.toUpperCase(), path, segments: path.split("/") })),
);

/** How well a called path names a route: null is not at all, and a literal segment beats `{}`. */
function score(called: string, route: Route): number | null {
  const segments = called.split("?")[0]!.replace(/\/$/, "").split("/");
  // `/v1/calls${query}`: what is glued to the last name is a query string.
  segments.push(segments.pop()!.replace(/(.)(\{\})+$/, "$1"));
  if (segments.length !== route.segments.length) return null;
  let total = 0;
  for (const [index, want] of segments.entries()) {
    const have = route.segments[index]!;
    if (want === have) total += 1;
    else if (want === "" || !have.startsWith("{")) return null;
  }
  return total;
}

function routesOf(call: ApiCall): Route[] {
  return call.paths.flatMap((path) => {
    const fits = ROUTES.filter((route) => call.methods.includes(route.method)).flatMap((route) => {
      const points = score(path, route);
      return points === null ? [] : [{ route, points }];
    });
    const best = Math.max(...fits.map((fit) => fit.points));
    return fits.filter((fit) => fit.points === best).map((fit) => fit.route);
  });
}

/** What a body may hold and what it must, over every shape the route accepts. */
function fieldsOf(schema: Schema): { known: Set<string>; required: Set<string> } {
  if (schema.$ref) return fieldsOf(api.components.schemas[schema.$ref.split("/").pop()!]!);
  const known = new Set(Object.keys(schema.properties ?? {}));
  let required = new Set(schema.required ?? []);
  const shapes = [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])].filter((each) => each.type !== "null").map(fieldsOf);
  for (const shape of shapes) shape.known.forEach((name) => known.add(name));
  if (shapes.length > 0) required = new Set([...shapes[0]!.required].filter((name) => shapes.every((s) => s.required.has(name))));
  return { known, required };
}

/** Requests whose path arrives as a prop or a callback, so no reader can follow it. */
const NOT_FOLLOWED: Record<string, string> = {
  "src/components/voicePreviewButton.tsx": "plays the address its screen hands it (`VOICE_PREVIEW_PATHS`, `voices/sample`)",
};

/**
 * Console routes the web app calls in a way the reader above cannot follow, or that nothing in
 * the web app calls, each with the reason. A route joins this list only by a decision; one that
 * is called again must leave it.
 */
const PLAYED = "played by the voice preview button, which is handed the address as a prop";
const API_ONLY = "read by nobody in the console: the list beside it carries the same row";
const UNCALLED: Record<string, string> = {
  "GET /v1/agents/engine-catalogue/preview": PLAYED,
  "GET /v1/ops/voices/hosted/preview": PLAYED,
  "GET /v1/ops/engine-setup/{engine}/voices/sample": PLAYED,
  "POST /v1/campaigns/{campaign_id}/stop":
    "the console's Stop pauses (founder, 16 Nov 2026) and Archive ends a campaign; Pip's `campaign_stop` and the public API end one for good",
  "POST /v1/admin/tenants/{tenant_id}/kb/{source_id}/publish":
    "the way back to an earlier version of a document (FLOWS §7); approving publishes (D-951), and no screen offers the way back",
  "POST /v1/agents/{agent_id}/script/opening-line/put-back":
    "undoes the notice writer on an agent's own opening (D-971, kept by D-1017); the owner puts a line's or a campaign's script back from its versions",
  "PUT /v1/first-run/name": "the agent is renamed on its own page",
  "GET /v1/agents/starters": "the steps are written for the business after the agent is made (D-965), so nothing previews them",
  "PUT /v1/organization/call-handling": "an account's defaults are set with every agent's reset, by `/all-agents`",
  "GET /v1/admin/tenants/{tenant_id}/agents/{agent_id}/call-handling": "the client's agents are read with a view-as session",
  "GET /v1/follow-ups/{follow_up_id}/runs/{run_id}": "one lead's steps in a Follow-up; the list shows the last one only",
  "GET /v1/leads": "the console asks `POST /v1/leads/search`, whose search words may not stand in an address",
  "GET /v1/leads/facets": "the POST twin takes the search words, which may not stand in an address",
  "GET /v1/leads/export.csv": "the POST twin takes the search words, which may not stand in an address",
  "GET /v1/callbacks/{callback_id}": API_ONLY,
  "GET /v1/copilot/jobs/{job_id}/events": "a job's progress arrives on the account's live stream",
  "GET /v1/admin/copilot/notes": "the operator's menu counts the clients at risk, so Pip's panel does not repeat it (D-936)",
  "GET /v1/copilot/uploads/{file_id}/content": "Pip's panel shows an attached file by its name",
  "GET /v1/admin/copilot/uploads/{file_id}/content": "Pip's panel shows an attached file by its name",
  "POST /v1/kb/sources": "the console adds knowledge as a file, a link or a note",
  "DELETE /v1/agents/{agent_id}/actions/{tool_id}": "the console deletes an action for every agent; Pip takes it off one",
  "GET /v1/admin/tenants/{tenant_id}/erasure/{request_id}": API_ONLY,
};

/** Routes no console calls by design: vendors, our call loop, probes and the public API. */
const NOT_THE_CONSOLES = /^\/(hooks|api|healthz)(\/|$)|^\/v1\/worker\//;

const key = (route: Route) => `${route.method} ${route.path}`;

describe("the app's requests against the routes the API serves", () => {
  let calls: ApiCall[] = [];
  beforeAll(() => {
    calls = apiCalls(appProgram());
  }, 180_000);

  it("reads the app's requests", () => {
    expect(calls.length).toBeGreaterThan(900);
    expect(calls.filter((call) => call.body !== null).length).toBeGreaterThan(200);
  });

  it("sends every request to a served route, with its method", () => {
    const lost = calls.filter(
      (call) => routesOf(call).length === 0 && !hasKey(NOT_FOLLOWED, call.where.split(":")[0]!),
    );
    expect(lost.map((call) => `${call.where} ${call.methods.join("|")} ${call.paths.join(" or ")}`)).toEqual([]);
  });

  it("sends the fields a route takes, and every one it requires", () => {
    const wrong: string[] = [];
    for (const call of calls) {
      if (!call.body) continue;
      const routes = routesOf(call);
      // More than one route: the fields of a union cannot be told apart by route.
      if (new Set(routes.map(key)).size !== 1) continue;
      const route = routes[0]!;
      const schema = api.paths[route.path]![route.method.toLowerCase()]!.requestBody?.content?.["application/json"]?.schema;
      if (!schema) continue;
      const { known, required } = fieldsOf(schema);
      const extra = call.body.filter((name) => !known.has(name));
      const missing = [...required].filter((name) => !call.body!.includes(name));
      if (extra.length > 0 || missing.length > 0)
        wrong.push(`${call.where} ${key(route)}: unknown [${extra.join(", ")}], missing [${missing.join(", ")}]`);
    }
    expect(wrong).toEqual([]);
  });

  it("has a caller for every route made for the consoles, or a reason", () => {
    const reached = new Set(calls.flatMap(routesOf).map(key));
    const consoles = ROUTES.filter((route) => !NOT_THE_CONSOLES.test(route.path)).map(key);
    expect(consoles.filter((route) => !reached.has(route) && !hasKey(UNCALLED, route))).toEqual([]);
  });

  it("keeps no reason for a route that is called, or gone", () => {
    const reached = new Set(calls.flatMap(routesOf).map(key));
    const served = new Set(ROUTES.map(key));
    expect(Object.keys(UNCALLED).filter((route) => reached.has(route) || !served.has(route))).toEqual([]);
  });
});
