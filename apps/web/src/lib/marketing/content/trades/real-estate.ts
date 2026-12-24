import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "real-estate",
  vertical: "real_estate",
  name: "Real estate",
  title: "AI telecaller for real estate: calling portal leads",
  description:
    "How an AI telecaller calls a 99acres, MagicBricks or ad lead, sorts the serious buyers, books the site visit, and gives the RERA number when asked.",
  heading: "AI telecaller for real estate",
  answer: "It calls your property enquiries, asks budget and area, and offers a site visit.",
  sections: [
    {
      id: "the-lead",
      heading: "Calls it handles",
      blocks: [
        {
          kind: "table",
          caption: "Where property enquiries come from, and how each reaches the agent",
          head: ["Source", "How it connects", "Good to know"],
          rows: [
            ["99acres, MagicBricks, Housing.com", "Ask your account manager at the portal to send leads to an address we give you", "The portal has to turn it on, so ask early"],
            ["Facebook and Instagram lead forms", "You connect the page", "Add a question where the person agrees to a call, or the lead is saved and not called"],
            ["Your own website form", "It posts to your private address", "Say on the form that you will call"],
            ["A board or newspaper number", "People call and the agent answers", "Give each project its own line to see which one brings calls"],
          ],
        },
        {
          kind: "p",
          text: "The agent calls from 9 am to 9 pm only. A portal enquiry already more than seven days old is saved to your list and not called. More is in [calling every new lead](/jobs/lead-call).",
        },
      ],
    },
    {
      id: "sample-call",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "An example call the agent places to a portal enquiry, written out in English.",
          lines: [
            { who: "Agent", says: "Hello Praveen garu, this is Lakshmi from Skyline Properties. You asked about our flats in Kompally this morning. Can you talk now?" },
            { who: "Buyer", says: "Tell me the price first." },
            { who: "Agent", says: "Two bedroom flats start at 62 lakh. The final figure depends on the floor. Does that suit you?" },
            { who: "Buyer", says: "A little high. I was thinking 55. Is your project RERA registered?" },
            { who: "Agent", says: "Yes. Shall I send the registration number on WhatsApp to this number, so you can check it?" },
            { who: "Buyer", says: "Yes." },
            { who: "Agent", says: "Sent. Would Sunday at 11 suit you to see the flat?" },
            { who: "Buyer", says: "Sunday is fine." },
          ],
        },
      ],
    },
    {
      id: "sorting",
      heading: "How leads are sorted",
      blocks: [
        {
          kind: "table",
          caption: "One way a small property office could sort its answers",
          head: ["What the person said", "What happens next"],
          rows: [
            ["Budget fits, buying within three months", "Assigned to a salesperson, and your team is alerted"],
            ["Agreed to a site visit", "Goes in the diary, and a reminder can follow"],
            ["Wanted to rent, or a wrong number", "Marked not interested and left alone"],
            ["Asked not to be called", "Added to your do-not-call list during the call"],
          ],
        },
      ],
    },
    {
      id: "site-visits",
      heading: "Bookings",
      blocks: [
        {
          kind: "p",
          text: "If one person shows all your sites, connect their Google Calendar and the agent books only when they are free. With several salespeople, let the agent note the time and your office assign it.",
        },
      ],
    },
    {
      id: "rera",
      heading: "RERA numbers and booking money",
      blocks: [
        {
          kind: "p",
          text: "Under the Real Estate (Regulation and Development) Act, 2016, a promoter may not advertise or sell in a project that needs registration until it is registered. Advertisements must show the project's registration number and the Authority's website. A registered agent may not help sell in a project that should be registered and is not. Telangana's Authority says that every real estate agent has to register.",
        },
        {
          kind: "list",
          items: [
            "Copy each project's registration number from its certificate into the agent's facts. If it is not there, the agent says it does not know.",
            "Take a project out of the facts until its registration comes through.",
            "Do not use a payment link for a flat booking. The Act stops a promoter taking more than ten per cent of the cost before a written agreement.",
          ],
        },
        {
          kind: "p",
          text: "We cannot tell you whether a phone call counts as an advertisement under the Act. Ask your lawyer.",
        },
      ],
    },
    {
      id: "not-for",
      heading: "Calls for your staff",
      blocks: [
        {
          kind: "p",
          text: "Bargaining, loan eligibility, title papers and a final price need your salesperson.",
        },
        {
          kind: "p",
          text: "The agent does not call bought lists. Before outbound calling opens, you accept a pledge to call only people who enquired with you or already deal with you.",
        },
      ],
    },
  ],
  sources: [
    {
      label: "Real Estate (Regulation and Development) Act, 2016, sections 3, 10, 11 and 13, on the Haryana RERA site",
      href: "https://haryanarera.gov.in/admincontrol/acts",
      read: "2026-12-23",
    },
    {
      label: "Telangana Real Estate Regulatory Authority, home page: registration of agents",
      href: "https://rera.telangana.gov.in/",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/jobs/lead-call", "/jobs/campaigns", "/industries/home-services"],
  closing: "Try it for your property office",
};
