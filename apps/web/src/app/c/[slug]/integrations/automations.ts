import type { Endpoint } from "@/lib/api/integrations";

/**
 * The three services that pass what we send on to any other app (D-1222). Each takes it at a link of
 * its own, so connecting one is pasting that link; to us it is a destination like the client's own
 * system, told apart by the link's host.
 *
 * The words in quotes are the names on each service's own screens, read 26 Dec 2026: Zapier
 * help.zapier.com/hc/en-us/articles/8496288690317 (and zapier.com/pricing for the plan), Make
 * apps.make.com/gateway, Pabbly connect.pabbly.com/integrations/webhook-by-pabbly.
 */
export const AUTOMATIONS = [
  {
    kind: "zapier",
    name: "Zapier",
    domain: "zapier.com",
    open: "https://zapier.com",
    steps: ["Start a Zap with “Webhooks by Zapier”.", "Choose “Catch Hook” as the event.", "Copy the link it shows and paste it here."],
    note: "Zapier needs a paid plan for this.",
  },
  {
    kind: "make",
    name: "Make",
    domain: "make.com",
    open: "https://www.make.com",
    steps: ["Start with “Webhooks” in Make.", "Choose “Custom webhook” and create one.", "Copy its address and paste it here."],
    note: null,
  },
  {
    kind: "pabbly",
    name: "Pabbly Connect",
    domain: "pabbly.com",
    open: "https://connect.pabbly.com",
    steps: ["Start a workflow with “Webhook by Pabbly”.", "Choose “Catch Webhook” as the trigger.", "Copy the link it shows and paste it here."],
    note: null,
  },
] as const;

export type Automation = (typeof AUTOMATIONS)[number];
export type AutomationKind = Automation["kind"];

/** The service a link belongs to, by its host; null for anybody else's address. */
export function automationOf(url: string | null | undefined): Automation | null {
  let host: string;
  try {
    host = new URL(url ?? "").hostname;
  } catch {
    return null;
  }
  return AUTOMATIONS.find((app) => host === app.domain || host.endsWith(`.${app.domain}`)) ?? null;
}

/** The active destinations of one service. */
export function connectedTo(app: Automation, endpoints: readonly Endpoint[] | undefined): Endpoint[] {
  return (endpoints ?? []).filter((e) => e.active && e.kind === "webhook" && automationOf(e.url)?.kind === app.kind);
}
