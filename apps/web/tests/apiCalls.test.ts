import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { hasKey } from "@/lib/lookup";

import { apiCalls, appProgram, openPaths, type ApiCall } from "./apiCalls";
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
  /** `client`: the route refuses an operator viewing the account (`core/rbac.publish_client_only`). */
  "x-whyb-realm"?: string;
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
const UNCALLED: Record<string, string> = {
  "GET /v1/ops/voices/hosted/preview": PLAYED,
  "GET /v1/ops/engine-setup/{engine}/voices/sample": PLAYED,
  "POST /v1/agents/{agent_id}/script/opening-line/put-back":
    "the Undo of the notice writer (D-971), kept by D-1017 when the agent's own script left the client's screens",
};

/**
 * Where a client-only write is reached with nobody asking whether this is an operator viewing the
 * account, each with the reason it cannot be pressed by one.
 */
const OPEN_BY_DESIGN: Record<string, string> = {
  "app/admin/assistant/page.tsx default": "the operator's own Pip, which draws none of the client's Pip; a view-as session has no Pip at all",
  "app/c/[slug]/billing/page.tsx default": "holds the payment for the drawer that starts it, `TopUp`, whose buttons ask `useOwnAccess`",
  "app/c/[slug]/agreements/page.tsx default": "the button follows the server's own `can_accept`, which is false for an operator",
};

/** Routes no console calls by design: vendors, our call loop, probes and the public API. */
const NOT_THE_CONSOLES = /^\/(hooks|api|healthz)(\/|$)|^\/v1\/worker\//;

const key = (route: Route) => `${route.method} ${route.path}`;

/**
 * `/v1/appointments` (D-1332) is written on both sides at once, and this half came first: its calls
 * are named here until the snapshot holds the routes, when the last test below asks for this to go.
 */
const SERVED_SOON = /^\/v1\/appointments(\/|\?|\{|$)/;

describe("the app's requests against the routes the API serves", () => {
  let calls: ApiCall[] = [];
  let openTo: ReturnType<typeof openPaths>;
  beforeAll(() => {
    const program = appProgram();
    calls = apiCalls(program);
    openTo = openPaths(program);
  }, 180_000);

  it("reads the app's requests", () => {
    expect(calls.length).toBeGreaterThan(900);
    expect(calls.filter((call) => call.body !== null).length).toBeGreaterThan(200);
  });

  it("sends every request to a served route, with its method", () => {
    const lost = calls.filter(
      (call) =>
        routesOf(call).length === 0 && !hasKey(NOT_FOLLOWED, call.where.split(":")[0]!) && !call.paths.every((path) => SERVED_SOON.test(path)),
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

  it("offers what only the client may do through a check that holds an operator", () => {
    const offered = new Set<string>();
    const explained = new Set<string>();
    let checked = 0;
    for (const call of calls) {
      const routes = routesOf(call).filter(
        (route) => route.method !== "GET" && api.paths[route.path]![route.method.toLowerCase()]!["x-whyb-realm"] === "client",
      );
      if (routes.length === 0 || !call.owner) continue;
      checked += 1;
      for (const by of openTo(call.owner)) {
        if (hasKey(OPEN_BY_DESIGN, by)) explained.add(by);
        else offered.add(`${key(routes[0]!)} from ${by}`);
      }
    }
    expect(checked).toBeGreaterThan(40);
    expect([...offered].sort()).toEqual([]);
    expect(Object.keys(OPEN_BY_DESIGN).filter((by) => !explained.has(by))).toEqual([]);
  });

  it("has a caller for every route made for the consoles, or a reason", () => {
    const reached = new Set(calls.flatMap(routesOf).map(key));
    const consoles = ROUTES.filter((route) => !NOT_THE_CONSOLES.test(route.path)).map(key);
    expect(consoles.filter((route) => !reached.has(route) && !hasKey(UNCALLED, route))).toEqual([]);
  });

  it("waits for no route that is served by now", () => {
    expect(ROUTES.filter((route) => SERVED_SOON.test(route.path)).map(key)).toEqual([]);
  });

  it("keeps no reason for a route that is called, or gone", () => {
    const reached = new Set(calls.flatMap(routesOf).map(key));
    const served = new Set(ROUTES.map(key));
    expect(Object.keys(UNCALLED).filter((route) => reached.has(route) || !served.has(route))).toEqual([]);
  });
});
