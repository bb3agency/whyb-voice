import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "hotels",
  vertical: "hospitality",
  name: "Hotels and stays",
  title: "AI phone agent for hotels: room enquiries day and night",
  description:
    "What a phone agent does with a hotel's room enquiries, why it should not confirm a room, and how to tell guests about ID and Form III before they arrive.",
  heading: "AI phone agent for hotels",
  answer: "It answers room enquiries day and night, and your front desk confirms the room.",
  sections: [
    {
      id: "why-direct",
      heading: "Calls it handles",
      blocks: [
        {
          kind: "table",
          caption: "Four kinds of hotel call",
          head: ["Who calls", "What they ask", "What the agent does"],
          rows: [
            ["Planning a week or more ahead", "Price, parking, distance, breakfast", "Answers from your facts and notes the dates"],
            ["On the road tonight", "Is there a room now, and how do I reach you?", "Puts them through to the desk"],
            ["Wedding and festival groups", "Ten rooms, two nights, a discount", "Notes the dates and offers the manager"],
            ["Guests already staying", "Hot water, late check-out, a lost charger", "Puts them through to the desk"],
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
          caption: "An example room enquiry to a hotel in Rajahmundry at 10:50 pm, written out in English.",
          lines: [
            { who: "Caller", says: "Hello, Godavari Residency? Do you have rooms on the 14th?" },
            { who: "Agent", says: "I can take your request for the 14th and the front desk will confirm it. How many nights, and how many of you?" },
            { who: "Caller", says: "One night. Three adults, two children. Wait, am I talking to a computer?" },
            { who: "Agent", says: "Yes, I'm an AI assistant for the hotel. I can take this down, or the desk can call you in the morning." },
            { who: "Caller", says: "It's fine, go on. What is the rate?" },
            { who: "Agent", says: "The family room is 2,800 rupees a night with breakfast, and an extra bed is 500." },
            { who: "Caller", says: "Good. So is it booked?" },
            { who: "Agent", says: "Not yet. The desk will confirm by 9 tomorrow morning. Please wait for that before you travel." },
          ],
        },
      ],
    },
    {
      id: "no-calendar",
      heading: "Bookings",
      blocks: [
        {
          kind: "p",
          text: "We do not connect directly to hotel booking software, so the agent cannot see which rooms are free and must not promise one. If your system has a web address that can answer \"is a family room free on this date\", your software person can connect it as a request made during the call.",
        },
        {
          kind: "p",
          text: "Your desk checks the register and confirms to the guest. A [reminder](/jobs/reminders) can go out the day before they arrive, with your map link and check-in time.",
        },
      ],
    },
    {
      id: "identity",
      heading: "ID and Form III",
      blocks: [
        {
          kind: "p",
          text: "Foreign guests: under rule 17 of the Immigration and Foreigners Rules, 2025, whoever runs the accommodation must have each foreign guest, including an Overseas Citizen of India cardholder, give their particulars and sign on arrival. The details go to the Registration Officer electronically in Form III within twenty-four hours, and departure details within twenty-four hours of leaving. You keep the record for at least a year. Homestays, hostels, lodges and paying guest houses are covered as well.",
        },
        {
          kind: "p",
          text: "Indian guests: we have no single rule to point you to. Ask your local police station what it expects you to check, and write the answer down for the agent.",
        },
        {
          kind: "note",
          title: "Collect the document at the desk",
          text: "The agent should only say which ID to bring. Do not have it ask for a passport or Aadhaar number by phone.",
        },
      ],
    },
    {
      id: "groups",
      heading: "Calls for your staff",
      blocks: [
        {
          kind: "p",
          text: "Wedding blocks, refunds and complaints belong to the manager. Have the agent put them through in the hours the manager takes calls, and offer a call back outside them. A small lodge where the owner answers the phone may not need an agent.",
        },
      ],
    },
  ],
  sources: [
    {
      label: "Immigration and Foreigners Rules, 2025, rule 17, Gazette copy on the Tripura High Court site",
      href: "https://www.thc.nic.in/Central%20Governmental%20Rules/Immigration%20and%20Foreigners%20Rules,%202025..pdf",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/jobs/receptionist", "/jobs/reminders", "/industries/restaurants"],
  closing: "Try it for your hotel",
};
