import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "insurance",
  vertical: "insurance",
  name: "Insurance",
  title: "AI voice agent for insurance offices: what it can do",
  description:
    "An AI voice agent can answer your insurance office's line, note renewals and claims, and book an advisor. It must not sell, and TRAI limits outgoing calls.",
  heading: "AI voice agent for insurance",
  answer: "It answers calls about renewals and claims, and books a time with a licensed advisor.",
  sections: [
    {
      id: "two-directions",
      heading: "Rules on outgoing calls",
      blocks: [
        {
          kind: "p",
          text: "On 16 December 2025 the telecom regulator, TRAI, told phone companies that every entity regulated by IRDAI had to move to the 1600 number series by 15 February 2026. After that date those entities may not place service or transactional calls from any other number, even to a customer who agreed to be called. We do not supply 1600 numbers.",
        },
        {
          kind: "table",
          caption: "What that means for an insurance office using our numbers",
          head: ["Job", "Our advice"],
          rows: [
            ["Answering customers who call you", "Go ahead. The direction is about calls you start"],
            ["Renewal reminder by WhatsApp", "The direction is about voice calls. Message customers who agreed to hear from you there"],
            ["Renewal reminder by phone call", "Not from our numbers, if IRDAI regulates your business"],
            ["Calling back a missed call", "This is also a call you start, so switch it off until you have checked"],
          ],
        },
        {
          kind: "p",
          text: "The direction does not say in so many words whether one individual agent working for an insurer is such an entity. If that is you, ask the insurer you represent, and get the answer in writing before any agent makes calls for you.",
        },
      ],
    },
    {
      id: "claims-call",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "An example claim call to an insurance office in Vijayawada, written out in English.",
          lines: [
            { who: "Agent", says: "Hello, Sujatha Insurance Services. How can I help?" },
            { who: "Caller", says: "My car was hit near the flyover. I have a policy through you people." },
            { who: "Agent", says: "I'm sorry to hear that. Is everyone safe?" },
            { who: "Caller", says: "Yes, only the car. Will they pay the full amount?" },
            { who: "Agent", says: "I can't say what will be paid. Our claims person, Rohan, can guide you. Shall I connect you to him now?" },
          ],
        },
        {
          kind: "p",
          text: "If Rohan does not pick up, the caller comes back to the agent and is offered a call back or a message.",
        },
      ],
    },
    {
      id: "never-says",
      heading: "What it never says",
      blocks: [
        {
          kind: "p",
          text: "When our assistant drafts your script, it adds an instruction to say nothing about what to insure, promise no returns, and never call a choice safe. Check that your script has it, then add these:",
        },
        {
          kind: "list",
          items: [
            "No premium, even roughly. Age, health and past claims change it.",
            "No comparison between two insurers or two plans.",
            "No yes or no on whether an illness or an accident is covered.",
            "No promise on how long a claim takes or what it pays.",
            "No advice to stop, surrender or switch a policy.",
          ],
        },
        {
          kind: "p",
          text: "Selling over the phone, which the regulator calls distance marketing, has its own IRDAI guidelines. We have not been able to confirm the version in force today, so this page does not summarise it. Do not let any agent sell or close a policy on a call until you have checked with your insurer.",
        },
      ],
    },
    {
      id: "renewals",
      heading: "Renewal reminders",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Connect your WhatsApp Business number", body: "Write the reminder as a message template and wait for WhatsApp to approve it." },
            { title: "Follow the renewal date", body: "The agent writes the date down on a call. Make a reminder that counts back from it. By default it can start up to 30 days ahead." },
            { title: "Remove the phone call step", body: "The ready-made reminder is a message, then a call. Take the call out and keep the message." },
          ],
        },
        {
          kind: "p",
          text: "The agent's notes can go to Zoho CRM, HubSpot, LeadSquared or a Google Sheet after each call. See [all integrations](/integrations).",
        },
      ],
    },
    {
      id: "fit",
      heading: "Who it suits",
      blocks: [
        {
          kind: "p",
          text: "It suits an office where calls come during client meetings. If you need an outgoing renewal team, we are not the right choice today.",
        },
        {
          kind: "p",
          text: "With {{voice}} you pay {{price}}, for the time you use. A call nobody picks up costs nothing.",
        },
      ],
    },
  ],
  sources: [
    {
      label: "TRAI, Direction on mandatory adoption of 1600-series numbers by IRDAI regulated entities, 16 December 2025",
      href: "https://trai.gov.in/sites/default/files/2025-12/Direction_16122025.pdf",
      read: "2026-12-23",
    },
    {
      label: "IRDAI policyholder site, Distance marketing",
      href: "https://policyholder.gov.in/en/distance-marketing",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/jobs/receptionist", "/integrations", "/pricing"],
  closing: "Try it for your insurance office",
  legal: true,
};
