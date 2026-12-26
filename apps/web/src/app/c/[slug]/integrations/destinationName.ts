import { automationOf } from "./automations";
import { LEADSQUARED_KIND, SHEET_KIND, type Endpoint } from "@/lib/api/integrations";

/** One destination's name, the same in its list, the delivery log and its filter: a sheet by its
 *  own name and tab, so two sheets are never the same words twice. */
export function destinationName(endpoint: Pick<Endpoint, "kind" | "name" | "url" | "worksheet">): string {
  if (endpoint.kind === SHEET_KIND) {
    return [endpoint.name ?? "Google Sheet", endpoint.worksheet ? `${endpoint.worksheet} tab` : null]
      .filter(Boolean)
      .join(", ");
  }
  if (endpoint.kind === LEADSQUARED_KIND) return "LeadSquared";
  const app = automationOf(endpoint.url);
  if (app) return app.name;
  try {
    return new URL(endpoint.url ?? "").host || "Your own system";
  } catch {
    return "Your own system";
  }
}
