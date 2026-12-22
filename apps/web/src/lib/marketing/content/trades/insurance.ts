import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "insurance",
  vertical: "insurance",
  name: "Insurance",
  title: "AI voice agent for insurance offices: what it can do",
  description:
    "An AI voice agent can answer your insurance office's line, note renewals and claims, and book an advisor. It must not sell, and TRAI limits outgoing calls.",
  heading: "An AI voice agent for insurance: strong at answering, limited at calling out",
  answer:
    "An AI voice agent suits an insurance office's incoming calls. It notes which policy is due and when, takes the first details of a claim, and books a time with a licensed advisor. It should never recommend a policy or quote a premium. Outgoing calls are different: TRAI allows businesses regulated by IRDAI to make service calls only from 1600 numbers, which we do not supply.",
  sections: [
    {
      id: "two-directions",
      heading: "Start with the rule that decides your set-up",
      blocks: [
        {
          kind: "p",
          text: "On 16 December 2025 the telecom regulator, TRAI, told phone companies that every entity regulated by IRDAI had to move to the 1600 number series by 15 February 2026. After that date those entities may not place service or transactional calls from any other number, even to a customer who agreed to be called.",
        },
        {
          kind: "table",
          caption: "What that means for an insurance office using our numbers",
          head: ["Job", "Our advice"],
          rows: [
            ["Answering customers who ring you", "Go ahead. The direction is about calls you start, not calls you answer"],
            ["Renewal reminder by WhatsApp", "The direction is about voice calls. Message customers who agreed to hear from you there"],
            ["Renewal reminder by phone call", "Not from our numbers, if IRDAI regulates your business"],
            ["Ringing back somebody whose call you missed", "This is also a call you start, so switch it off until you have checked"],
          ],
        },
        {
          kind: "p",
          text: "The direction speaks of entities regulated by IRDAI. It does not say in so many words whether one individual agent working for an insurer is such an entity. If that is you, ask the insurer you represent, and get the answer in writing before any agent dials for you.",
        },
      ],
    },
    {
      id: "claims-call",
      heading: "The call that matters most is not a sale",
      blocks: [
        {
          kind: "p",
          text: "Renewals bring in money, but the claim call decides whether the family stays with you. It often comes from a roadside or a hospital corridor, at an hour when your office is shut. The caller does not want a menu. They want to know what to do first, and that a person will ring.",
        },
        {
          kind: "script",
          caption: "An example claim call to an insurance office in Vijayawada, written out in English. The agent hands it over in under a minute.",
          lines: [
            { who: "Agent", says: "Hello, Sujatha Insurance Services. How can I help?" },
            { who: "Caller", says: "My car was hit near Benz Circle. I have a policy through you people." },
            { who: "Agent", says: "I'm sorry to hear that. Is anyone hurt?" },
            { who: "Caller", says: "No, no. Only the car. The bumper is gone and it won't start." },
            { who: "Agent", says: "Good that everyone is safe. May I have the car's number?" },
            { who: "Caller", says: "It is in my father's name. Will they pay the full amount?" },
            { who: "Agent", says: "I can't say what will be paid. Our claims person can guide you. Shall I connect you to him now?" },
            { who: "Caller", says: "Yes, quickly please." },
            { who: "Agent", says: "Connecting you to Ravi now." },
          ],
        },
        {
          kind: "p",
          text: "If Ravi does not pick up, the caller comes back to the agent on the same call and is offered a call back or the chance to leave a message. Set the hours each person takes calls, and nobody's own phone rings at midnight unless they chose that.",
        },
      ],
    },
    {
      id: "never-says",
      heading: "What it must never say",
      blocks: [
        {
          kind: "p",
          text: "When our assistant drafts a script for a business that deals in money, it adds a standing instruction: say nothing about what to insure, promise no returns, and never call a choice safe. Check that yours has it. For insurance, add these lines to your own script.",
        },
        {
          kind: "list",
          items: [
            "No premium, not even roughly. Age, health and past claims change it.",
            "No comparison between two insurers or two plans.",
            "No yes or no on whether an illness or an accident is covered.",
            "No promise on how long a claim takes or what it pays.",
            "No advice to stop, surrender or switch a policy.",
          ],
        },
        {
          kind: "p",
          text: "Each of these ends the same way: an advisor will explain, and when is a good time? Selling over the phone, which the regulator calls distance marketing, has its own IRDAI guidelines. We have not been able to confirm the version in force today, so this page does not summarise it. Do not let any agent sell or close a policy on a call without checking with your insurer.",
        },
      ],
    },
    {
      id: "renewals",
      heading: "Catching a renewal without dialling anybody",
      blocks: [
        {
          kind: "p",
          text: "People ring about one thing and mention another. Someone asking for a policy copy will say, if asked, that the bike insurance ends next month. The agent asks, writes the date as a real date, and that date can then start a message.",
        },
        {
          kind: "steps",
          items: [
            { title: "Connect your own WhatsApp Business number", body: "Write the reminder as a message template and wait for WhatsApp to approve it." },
            { title: "Follow the renewal date", body: "Make a reminder that counts back from it. By default it can start up to 30 days ahead." },
            { title: "Remove the phone call step", body: "The ready-made reminder is a message, then a call. Take the call out and keep the message." },
            { title: "Give the reply to a person", body: "The customer answers your WhatsApp or rings your office, and an advisor takes it from there." },
          ],
        },
        {
          kind: "p",
          text: "Your advisors may already work in Zoho CRM, HubSpot or LeadSquared, or simply in a Google Sheet. The agent's notes can go there after each call, so nobody types a policy date twice. See [the services that connect](/integrations).",
        },
      ],
    },
    {
      id: "fit",
      heading: "Who should wait",
      blocks: [
        {
          kind: "p",
          text: "If your whole plan is an outgoing renewal team, we are not the right choice today. If you have two advisors, a line that rings during client meetings, and claims that arrive on Sunday, answering alone is worth trying. With {{voice.clear}} you pay {{price.clear}} for the time you use, and a call nobody picks up costs nothing.",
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
  updated: "2026-12-23",
  related: ["/jobs/receptionist", "/integrations", "/pricing"],
  closing: "Be there for the claim call, whatever the hour",
  legal: true,
};
