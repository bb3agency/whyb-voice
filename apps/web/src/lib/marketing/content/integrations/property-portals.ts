import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "property-portals",
  service: "99acres, MagicBricks and Housing.com",
  logo: null,
  does: "Calls new enquiries and asks about budget, area and a visit day.",
  group: "leads-in",
  title: "Call 99acres, MagicBricks and Housing.com leads",
  description:
    "How a property office sends 99acres, MagicBricks and Housing.com enquiries to a phone agent, what to ask your account manager for, and what to check first.",
  heading: "Call 99acres, MagicBricks and Housing.com leads",
  answer:
    "Your portal sends each enquiry to an address we give you, and the agent calls to ask about budget, area and a site visit. The portal has to agree first.",
  sections: [
    {
      id: "ask-first",
      heading: "Ask your portal first",
      blocks: [
        {
          kind: "p",
          text: "We found no public page from 99acres, MagicBricks or Housing.com on sending leads to another system, so we cannot promise that your plan includes it. LeadSquared, another CRM, tells its customers to give the web address to their [99acres account manager](https://help.leadsquared.com/?p=16500), and says the same for [MagicBricks](https://help.leadsquared.com/?p=16722). Ours works in the same way.",
        },
        {
          kind: "p",
          text: "Ask your account manager two things: does my package include sending leads to a CRM by web address, and how many days will it take?",
        },
      ],
    },
    {
      id: "message",
      heading: "How to set it up",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Make one source for each portal", body: "Open Lead sources & hours, press Add source, choose Portal or CRM and pick the portal. You can then see which one a buyer came from." },
            { title: "Copy the address", body: "It appears once. It carries a secret, so send it only to the portal." },
            { title: "Use Copy message for account manager", body: "This button writes the request for you: the address, how to send (HTTPS POST, as JSON or a form) and the names of the fields." },
            { title: "Ask for one test lead", body: "When they say it is on, have them send one with your own number. It should show under Recent deliveries." },
          ],
        },
        {
          kind: "p",
          text: "If your portal uses other names, open the source's menu, choose to adjust the field names and type what they send. A lead sent as XML cannot be read, so ask for JSON or a form post.",
        },
      ],
    },
    {
      id: "call",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "A made-up example for an office in Rajahmundry",
          lines: [
            { who: "Agent", says: "Good morning, this is the AI assistant from Godavari Homes. You enquired on 99acres about the two bedroom flat in Danavaipeta. Is this a good time?" },
            { who: "Buyer", says: "Yes, is it still there?" },
            { who: "Agent", says: "I will have the office confirm that today. May I ask your budget, and whether you need a loan?" },
            { who: "Buyer", says: "Up to fifty five lakhs, with a loan." },
            { who: "Agent", says: "Noted. Would Saturday or Sunday suit you for a visit?" },
          ],
        },
        {
          kind: "p",
          text: "The answers go into the lead as separate fields. With [Google Calendar](/integrations/google-calendar) connected, the agent can put the visit into a free slot.",
        },
      ],
    },
    {
      id: "limits",
      heading: "Who gets a call",
      blocks: [
        {
          kind: "list",
          items: [
            "An enquiry less than seven days old is called. Older ones stay in your list for you to handle.",
            "Calls keep to the hours you set, inside 9 am to 9 pm. A late night enquiry waits, or is held for you, as you choose.",
            "Somebody who has told you not to call is not called.",
            "The same enquiry sent twice is called once, if the portal sends its lead ID.",
          ],
        },
        {
          kind: "note",
          title: "Send fresh enquiries only",
          text: "Do not send old contact lists or numbers a broker sold you. Our agents do not make cold calls.",
        },
      ],
    },
    {
      id: "one-plan",
      heading: "Choose the agent and hours",
      blocks: [
        {
          kind: "p",
          text: "One Follow-up named Call new leads decides who calls and how many tries to make, for every portal. Each portal has its own on and off switch, field names and address. When you replace an address, the earlier one can go on working for up to 24 hours.",
        },
        {
          kind: "p",
          text: "Press Send test lead beside a portal to check it. It tells you whether a lead like that would be called and why. No phone is called.",
        },
      ],
    },
    {
      id: "not-doing",
      heading: "What it does not do",
      blocks: [
        {
          kind: "p",
          text: "It does not log in to a portal, edit or refresh listings, spend credits, reply to chats or mark a lead as contacted there.",
        },
      ],
    },
    {
      id: "stops",
      heading: "If it stops working",
      blocks: [
        {
          kind: "p",
          text: "If the portal stops sending, we cannot see that by ourselves. Look at the last lead's date on the source. If it is getting old, ask the portal, then send another test.",
        },
      ],
    },
  ],
  sources: [
    { label: "LeadSquared Help, Integrate 99acres with LeadSquared", href: "https://help.leadsquared.com/?p=16500", read: "2026-12-23" },
    { label: "LeadSquared Help, Integrate MagicBricks with LeadSquared", href: "https://help.leadsquared.com/?p=16722", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/jobs/lead-call", "/integrations/google-calendar", "/integrations/leadsquared"],
  closing: "Connect your property portals",
};
