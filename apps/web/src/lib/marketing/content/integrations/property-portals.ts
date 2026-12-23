import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "property-portals",
  service: "99acres, MagicBricks and Housing.com",
  logo: null,
  does: "Rings people who enquire on 99acres, MagicBricks or Housing.com and asks budget, area and visit day.",
  group: "leads-in",
  title: "Call 99acres, MagicBricks and Housing.com leads",
  description:
    "How a property office sends 99acres, MagicBricks and Housing.com enquiries to a phone agent, what to ask your account manager for, and what to check first.",
  heading: "Property portal enquiries, called back by a phone agent",
  answer:
    "Your portal's account manager points your leads at an address we give you. Each enquiry then becomes a lead in WHYB Voice, and the agent calls the person to ask about budget, area and a site visit. The portal has to agree to send them, so ask that question first.",
  sections: [
    {
      id: "ask-first",
      heading: "The portal decides whether this is possible",
      blocks: [
        {
          kind: "p",
          text: "We could not find a public page from 99acres, MagicBricks or Housing.com that explains how to send leads to another system. So we will not promise that your plan includes it. What we did find is how another CRM does it: LeadSquared tells its own customers to give the web address to their [99acres account manager](https://help.leadsquared.com/?p=16500), and says the same for [MagicBricks](https://help.leadsquared.com/?p=16722). Ours works in the same way.",
        },
        {
          kind: "p",
          text: "Before you spend time on anything else, ring or write to your account manager and ask two things: does my package include sending leads to a CRM by web address, and how many days will it take?",
        },
      ],
    },
    {
      id: "message",
      heading: "What to send your account manager",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Make one source for each portal", body: "Open Lead sources & hours, press Add source, choose Portal or CRM and pick the portal. An office on all three portals makes three, so you can see which one a buyer came from." },
            { title: "Copy the address", body: "It appears once. It carries a secret, so send it only to the portal." },
            { title: "Use Copy message for account manager", body: "This button writes the request for you: the address, how to send (HTTPS POST, as JSON or a form) and the names of the fields." },
            { title: "Ask for one test lead", body: "When they say it is on, have them send one with your own number. It should show under Recent deliveries." },
          ],
        },
        {
          kind: "table",
          caption: "The field names our message asks the portal to use",
          head: ["Field", "What the agent does with it"],
          rows: [
            ["phone", "The number to call. Without it there is no lead"],
            ["name", "Greets the person"],
            ["project", "Says which listing or project the call is about"],
            ["city", "Checks the area they want"],
            ["message", "Picks up what they typed, such as a 2 BHK or a corner plot"],
            ["email", "Kept on the lead"],
            ["lead_id", "Stops the same enquiry being called twice"],
          ],
        },
        {
          kind: "p",
          text: "Portals may use names of their own. If yours does, open the source's menu, choose to adjust the field names and type what they send. A lead sent as XML cannot be read, so ask for JSON or a form post.",
        },
      ],
    },
    {
      id: "call",
      heading: "What the call is for",
      blocks: [
        {
          kind: "p",
          text: "Portal buyers often enquire on several flats in one sitting. The first call does not need to sell. It needs to find out whether this is a real buyer for something you have, and fix a time to see it.",
        },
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
          text: "The answers go into the lead as separate fields: budget, location, BHK, timeline and site visit. If you connect [Google Calendar](/integrations/google-calendar), the agent can put the visit into a free slot instead of only noting a day.",
        },
      ],
    },
    {
      id: "limits",
      heading: "Who gets a call and who does not",
      blocks: [
        {
          kind: "list",
          items: [
            "We treat what these portals send as the person's own enquiry, so it is called when it is less than seven days old.",
            "Older ones stay in your list for you to handle by hand.",
            "Calls keep to the hours you set, never before 9 am or after 9 pm. A late night enquiry waits, or is held for you, as you choose.",
            "Somebody who has told you not to call is not called.",
          ],
        },
        {
          kind: "note",
          title: "Do not send old contact lists down this route",
          text: "This address is for fresh enquiries. A sheet of numbers that a broker sold you is not an enquiry, and our agents do not make cold calls.",
        },
      ],
    },
    {
      id: "one-plan",
      heading: "Which agent calls, and what each portal can change",
      blocks: [
        {
          kind: "p",
          text: "One Follow-up named Call new leads decides who rings and how many tries to make. It covers every portal. What you control per portal is simple: on or off, its field names, and a new address if the old one leaks. When you replace an address, the earlier one can go on working for up to 24 hours, which gives the account manager a day to swap it.",
        },
        {
          kind: "p",
          text: "Press Send test lead beside a portal to check the whole path. It tells you whether a lead like that would be called and why, and nobody's phone rings.",
        },
      ],
    },
    {
      id: "not-doing",
      heading: "What this connection leaves alone",
      blocks: [
        {
          kind: "p",
          text: "We only receive. The agent does not log in to a portal, edit or refresh listings, spend credits, reply to chats or mark a lead as contacted there. If the portal stops sending, we cannot see that by ourselves; what you will notice is the last lead's date on the source getting old. Ask the portal, then send another test.",
        },
        {
          kind: "p",
          text: "Your own agents should still take the visit, the bargaining and the papers. If you get five enquiries a week and call each one within minutes already, you may not need this. It helps when enquiries come at night, on Sundays, or thirty at a time after a new launch. See [what property offices use it for](/industries/real-estate).",
        },
      ],
    },
  ],
  sources: [
    { label: "LeadSquared Help, Integrate 99acres with LeadSquared", href: "https://help.leadsquared.com/?p=16500", read: "2026-12-23" },
    { label: "LeadSquared Help, Integrate MagicBricks with LeadSquared", href: "https://help.leadsquared.com/?p=16722", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/jobs/lead-call", "/integrations/google-calendar", "/integrations/leadsquared"],
  closing: "Ask your portal today, and be ready when the leads come",
};
