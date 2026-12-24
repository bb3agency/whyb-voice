/**
 * The pages that lead to others, each with the heading and the one description it uses in
 * three places: its own hero, its search result and its share picture
 * (`app/share/[kind]/route.ts`). Kept together so the three cannot say different things;
 * /developers words its own search result, in the terms a developer searches for.
 */
export const HUBS = {
  "/guides": {
    heading: "Guides to business calling",
    description:
      "The calling rules, number series, costs and call scripts an Indian business asks about, " +
      "with links to the official pages.",
  },
  "/industries": {
    heading: "Your business, your questions",
    description:
      "What an AI phone agent asks and what the owner receives, for clinics, property offices, " +
      "insurance and coaching in Andhra Pradesh and Telangana.",
  },
  "/integrations": {
    heading: "Connect your tools",
    description:
      "Connect your lead portals, Google Calendar, Google Sheets, WhatsApp, Zoho CRM, HubSpot " +
      "and Razorpay once, and let your phone agents use them on every call.",
  },
  "/telugu": {
    heading: "A Telugu AI voice agent",
    description:
      "An AI agent that takes and makes business calls in Telugu, and moves to Hindi or English " +
      "with the caller. With an example, and what we have not measured.",
  },
  "/resources": {
    heading: "Guides and help",
    description:
      "Where to start on this site, the published legal documents, and a plain-language " +
      "glossary of the words WHYB Voice uses.",
  },
  "/business-types": {
    heading: "Choose your kind of business",
    description:
      "The kinds of business you can choose at signup, and the details an agent for " +
      "each one writes down from every call before you change a thing.",
  },
  "/developers": {
    heading: "API and webhooks",
    description:
      "Send leads in, place calls and hear what happened: keys, versions, limits, and what each " +
      "request needs.",
  },
} as const;

export type HubPath = keyof typeof HUBS;
