/**
 * The pages that lead to others, each with the heading and the one description it uses in
 * three places: its own hero, its search result and its share picture
 * (`app/share/[kind]/route.ts`). Kept together so the three cannot say different things;
 * /developers words its own search result, in the terms a developer searches for.
 */
export const HUBS = {
  "/guides": {
    heading: "Business calling in India, answered plainly",
    description:
      "The calling rules, number series, costs and call scripts an Indian business asks about, " +
      "each answered plainly, and the rules with their official pages.",
  },
  "/industries": {
    heading: "It asks the questions your trade actually asks",
    description:
      "What an AI phone agent asks and what the owner receives, for clinics, property offices, " +
      "insurance and coaching in Andhra Pradesh and Telangana.",
  },
  "/integrations": {
    heading: "Connect it once, use it on every call",
    description:
      "Connect your lead portals, Google Calendar, Google Sheets, WhatsApp, Zoho CRM, HubSpot " +
      "and Razorpay once, and let your phone agents use them on every call.",
  },
  "/telugu": {
    heading: "A Telugu AI voice agent for your business calls",
    description:
      "An AI agent that takes and makes business calls in Telugu, and moves to Hindi or English " +
      "with the caller. With an example, and what we have not measured.",
  },
  "/resources": {
    heading: "Where to start, and what the words mean",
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
    heading: "Connect your systems to your agents",
    description:
      "Send leads in, place calls and hear what happened: keys, versions, limits, and what each " +
      "request needs.",
  },
} as const;

export type HubPath = keyof typeof HUBS;
