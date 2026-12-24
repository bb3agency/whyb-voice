import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "home-services",
  vertical: "local_services",
  name: "Home services",
  title: "AI phone agent for home services and repair visits",
  description:
    "For AC, plumbing, electrical and appliance repair: how a phone agent books a visit, checks the area, states the visit charge and calls back missed jobs.",
  heading: "AI phone agent for home services",
  answer: "It checks the area, states your visit charge and books the technician.",
  sections: [
    {
      id: "the-missed-job",
      heading: "Calls it handles",
      blocks: [
        {
          kind: "p",
          text: "Keep your number and [forward the calls you do not pick up](/jobs/receptionist) to the agent. If a call to the agent's own line fails to connect, it can [call that person back five minutes later](/jobs/missed-call-call-back), once.",
        },
        {
          kind: "p",
          text: "It gives your visit charge. It does not guess the fault or the repair cost.",
        },
      ],
    },
    {
      id: "five-things",
      heading: "What it asks",
      blocks: [
        {
          kind: "table",
          caption: "Questions that save a wasted trip",
          head: ["Ask", "Because"],
          rows: [
            ["Which area, and a landmark?", "You may not go there, or not today"],
            ["What is it doing, and since when?", "Not cooling and not switching on need different parts"],
            ["Which make, and roughly how old?", "You may not repair that make, or it may be under warranty"],
            ["Who will be home, and until when?", "Somebody has to open the door"],
            ["Is the visit charge all right?", "They agree to it before you travel"],
          ],
        },
      ],
    },
    {
      id: "sample-call",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "An example call to an appliance repair business in Hyderabad, written out in English.",
          lines: [
            { who: "Agent", says: "CoolCare Services, hello. What needs fixing?" },
            { who: "Caller", says: "AC is on but no cooling. How much for gas filling?" },
            { who: "Agent", says: "It may not be the gas, so the technician checks first. The visit is 400 rupees, and he tells you the cost before he starts. Is that all right?" },
            { who: "Caller", says: "Okay. Can he come today? I am in Miyapur, near the metro." },
            { who: "Agent", says: "We cover Miyapur. The next free time is 5 this evening." },
            { who: "Caller", says: "I reach home at 6:30." },
            { who: "Agent", says: "Tomorrow at 10, or at 6 in the evening?" },
            { who: "Caller", says: "Tomorrow 6. It's a split AC, five years old." },
            { who: "Agent", says: "Booked for 6 tomorrow evening. Which flat is it?" },
            { who: "Caller", says: "402, Lakshmi Towers." },
          ],
        },
      ],
    },
    {
      id: "diary",
      heading: "Bookings",
      blocks: [
        {
          kind: "list",
          items: [
            "Working alone: connect your own Google Calendar. The agent treats anything in it as busy.",
            "Travel time: if a job takes an hour, book ninety minutes.",
            "Two trades: give each its own line, and each line its own calendar.",
            "Several people doing the same work: skip the calendar. Let the agent note morning or evening, and let your office send someone.",
          ],
        },
        {
          kind: "p",
          text: "The agent tells you when a customer wants another day. It does not move a booking already in the calendar.",
        },
      ],
    },
    {
      id: "danger",
      heading: "Gas leaks and electric shocks",
      blocks: [
        {
          kind: "p",
          text: "Put the emergency numbers you want used in the agent's facts. Say in your script that a caller in danger is told to call them at once. Do not ask the agent to talk anyone through a fix.",
        },
      ],
    },
    {
      id: "more-work",
      heading: "Calls it can make",
      blocks: [
        {
          kind: "list",
          items: [
            "IndiaMART enquiries: connect it, and the agent can call a buyer who wrote to you directly. Leads you bought there, and people who only viewed your catalogue, are saved but not called.",
            "Last year's AC customers, before summer, from your own bill book. Say who you are and when you last came.",
          ],
        },
      ],
    },
    {
      id: "who-it-suits",
      heading: "Who it suits",
      blocks: [
        {
          kind: "p",
          text: "It suits you if calls come while you are at work on a job. If you get five calls a day and someone can answer them, you do not need it.",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/jobs/missed-call-call-back", "/jobs/receptionist", "/pricing"],
  closing: "Try it for your repair business",
};
