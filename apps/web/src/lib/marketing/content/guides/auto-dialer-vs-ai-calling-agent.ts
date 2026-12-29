import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "auto-dialer-vs-ai-calling-agent",
  title: "Auto dialer or AI calling agent: what each one does",
  description:
    "What auto dialer and bulk calling software does, the staff it still needs, how an AI calling agent differs, and the TRAI rule that covers both.",
  heading: "Auto dialer or AI calling agent?",
  answer:
    "An auto dialer calls the numbers on your list and, when someone picks up, plays a recording or connects one of your staff. An AI calling agent calls the same list and holds the conversation itself. Neither gives you permission to call strangers.",
  sections: [
    {
      id: "three-kinds",
      heading: "Three kinds of calling software",
      blocks: [
        {
          kind: "p",
          text: "“Automatic calling software” and “bulk calling software” can mean any of these.",
        },
        {
          kind: "table",
          caption: "What happens when the person says hello",
          head: ["Product", "The person hears", "Your staff must", "You learn"],
          rows: [
            ["Dialer with staff", "One of your team", "Be free at that second, and talk", "What your staff write down"],
            ["Recorded broadcast", "A recording, the same for everyone", "Record it, then handle whoever calls back", "Who picked up, perhaps which key they pressed"],
            ["AI calling agent", "A voice that answers what they say", "Write the script, then call the interested ones", "The answers, a summary and the recording of each call"],
          ],
        },
      ],
    },
    {
      id: "staff-time",
      heading: "Staff time compared",
      blocks: [
        {
          kind: "p",
          text: "Take 300 past customers due for a yearly service. Assume 120 pick up, talk for two minutes each, and 25 want a date. Your own figures will differ.",
        },
        {
          kind: "table",
          caption: "The same 300 people, on those assumptions",
          head: ["What we compare", "Dialer with staff", "AI calling agent"],
          rows: [
            ["Talking done by your people", "240 minutes, plus notes after each call", "Only the 25 who want a date, if you wish to call them"],
            ["The 180 who did not pick up", "Try again on another day", "Tried again by itself. A campaign makes three tries in all unless you change it"],
            ["If four answer at once", "Four staff, or someone hears silence", "Several calls run together, up to your account's limit"],
            ["What you pay us", "Nothing", "240 minutes of talk. With {{voice}} that is {{price}}. The unanswered calls are free"],
          ],
        },
      ],
    },
    {
      id: "one-call",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "Example only: an AC service firm's agent calls a past customer",
          lines: [
            { who: "Agent", says: "Hello, this is the AC service centre calling. We serviced your AC last March and it is due again. Would you like a date before the summer rush?" },
            { who: "Customer", says: "What are you charging now?" },
            { who: "Agent", says: "A normal service is 600 rupees for one split AC. Gas is extra, and only if it needs it." },
            { who: "Customer", says: "I am driving. Call me at six." },
            { who: "Agent", says: "I will call you at six this evening. Drive safely." },
          ],
        },
        {
          kind: "p",
          text: "If the customer had said “do not call me again”, the number would have gone on the firm's do-not-call list during the call, and no later campaign would call it.",
        },
      ],
    },
    {
      id: "rules",
      heading: "TRAI's rules cover both",
      blocks: [
        {
          kind: "p",
          text: "TRAI's announcement of 18 September 2026 puts all calls started by software, without a person dialling, in one group, and it names both autodialling and artificial voices.",
        },
        {
          kind: "list",
          items: [
            "Whoever makes such calls must tell their telecom operator in advance, with the numbers the calls will come from. Calls made without that are treated as spam.",
            "Someone who enquired with you in writing or online may be contacted about it for seven days from the enquiry.",
            "Three complaints in ten days can start action against a caller whose number the operators' systems have also flagged.",
            "The 140 number series is for promotional calls. The 1600 and 1601 series are for service and transaction calls.",
          ],
        },
        {
          kind: "p",
          text: "The announcement does not say when each part starts, so check that with your operator. TRAI's 2025 rules also speak of registering businesses that make commercial calls. How far that reaches a small firm calling its own customers is a question for your operator or a lawyer. We do not settle it here.",
        },
      ],
    },
    {
      id: "no-cold-calls",
      heading: "No cold calls",
      blocks: [
        {
          kind: "p",
          text: "If your plan is a bought list of 50,000 numbers, we are not the right company. In our product:",
        },
        {
          kind: "list",
          items: [
            "Your business is verified, and the owner accepts a no-cold-calls pledge, before the first outgoing call.",
            "You confirm the numbers your agents call from. A call from any other number is refused.",
            "Each list needs its source and the date people agreed to be called. “Purchased list” is one of the choices, and choosing it stops the campaign.",
            "Calls go out between 9 am and 9 pm, after a do-not-call check on each one.",
            "Promotional lists wait until a check against the national preference register is on record.",
          ],
        },
        {
          kind: "p",
          text: "The full list of what a campaign must pass is on [the rules page](/trust#who-is-called).",
        },
      ],
    },
    {
      id: "choose",
      heading: "Which to choose",
      blocks: [
        {
          kind: "list",
          items: [
            "Three or more people whose whole job is to talk, and long calls: a dialer.",
            "One fixed message to people who expect it: a broadcast, or a WhatsApp.",
            "Many short calls with the same questions, and nobody free to make them: an AI agent.",
            "A list you did not collect yourself: none of them.",
          ],
        },
        {
          kind: "p",
          text: "WHYB Voice does the middle two. For each campaign you choose: your agent talks with the person, or one message plays and the call ends. The message is words you type, said by one of our voices, or your own recording. Nobody can ask a played message a question, so keep it for people who expect it.",
        },
      ],
    },
  ],
  sources: [
    { label: "TRAI, Press Release No. 119 of 2026 on the third amendment to TCCCPR 2018", href: "https://www.trai.gov.in/sites/default/files/2026-09/PR_No119of2026.pdf", read: "2026-12-23" },
    { label: "TRAI, TCCCPR 2018, definitions of Auto Dialer Call and Robo Calls", href: "https://www.trai.gov.in/sites/default/files/2024-09/RegulationUcc19072018.pdf", read: "2026-12-23" },
    { label: "TRAI, TCCCPR (Second Amendment) Regulations 2025, regulation 3", href: "https://trai.gov.in/sites/default/files/2025-02/Regulation_12022025.pdf", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-29",
  related: ["/jobs/campaigns", "/trust", "/guides/ai-calling-agent-price-in-india"],
  closing: "Try it on your own phone",
  legal: true,
};
