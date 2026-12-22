import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "hotels",
  vertical: "hospitality",
  name: "Hotels and stays",
  title: "AI phone agent for hotels: room enquiries day and night",
  description:
    "What a phone agent does with a hotel's room enquiries, why it should not confirm a room, and how to tell guests about ID and Form III before they arrive.",
  heading: "Room enquiries answered at night, with the front desk still in charge of rooms",
  answer:
    "A phone agent for a hotel or lodge answers room enquiries at any hour. It gives your tariff, check-in time and directions, notes the dates and number of guests, and passes the request to your front desk to confirm. It cannot see which rooms are free, so it must not promise one. It also tells guests which ID to bring.",
  sections: [
    {
      id: "why-direct",
      heading: "A direct call is a guest you do not share",
      blocks: [
        {
          kind: "p",
          text: "People who ring a hotel have often already seen it on a travel site and want to hear a voice: is it really near the temple, is the road noisy, can five of us fit. Answer those and you may get the booking without a middleman. But they ring from a train at 11 pm, or at 6 am outside the bus stand, when one night clerk is asleep or showing somebody upstairs.",
        },
        {
          kind: "list",
          items: [
            "From out of town, a week or more ahead: price, parking, distance, breakfast.",
            "On the road tonight: is there a room now, and how do I reach you?",
            "Festival and wedding dates: ten rooms, two nights, and a discount please.",
            "Guests already staying: hot water, a late check-out, a lost charger.",
          ],
        },
        {
          kind: "p",
          text: "The second and fourth kinds need a human within minutes. Let the agent put them through to the desk, and leave the first kind entirely to it.",
        },
      ],
    },
    {
      id: "sample-call",
      heading: "A family of five, and the question about the machine",
      blocks: [
        {
          kind: "script",
          caption: "An example room enquiry to a hotel in Rajahmundry at 10:50 pm, written out in English.",
          lines: [
            { who: "Caller", says: "Hello, Godavari Residency? Do you have rooms on the 14th?" },
            { who: "Agent", says: "I can take your request for the 14th and the front desk will confirm it. How many nights, and how many of you?" },
            { who: "Caller", says: "One night. Three adults, two children." },
            { who: "Agent", says: "A family room takes four, and we can add one extra bed. How old are the children?" },
            { who: "Caller", says: "Six and nine. Wait, am I talking to a computer?" },
            { who: "Agent", says: "Yes, I'm an AI assistant for the hotel. I can take this down, or the desk can ring you in the morning." },
            { who: "Caller", says: "It's fine, go on. What is the rate?" },
            { who: "Agent", says: "The family room is 2,800 rupees a night with breakfast. The extra bed is 500." },
            { who: "Caller", says: "Is the ghat walkable? My mother can't walk much." },
            { who: "Agent", says: "It is about one kilometre, so an auto is easier for her. We have a lift, and I'll note that you'd like a lower floor." },
            { who: "Caller", says: "Good. So it's booked?" },
            { who: "Agent", says: "Not yet. The desk will confirm by 9 tomorrow morning. Please don't travel on this call alone." },
          ],
        },
        {
          kind: "p",
          text: "That last answer is the one to test yourself. Ring your own number and push for a yes. An agent that says booked when nothing is booked will put a tired family at your counter with no room.",
        },
      ],
    },
    {
      id: "no-calendar",
      heading: "Why it cannot sell the room by itself",
      blocks: [
        {
          kind: "p",
          text: "We do not connect directly to hotel booking software. The agent's Google Calendar booking is made for one doctor or one meeting room, not twenty rooms of three kinds across several nights. If your system has a web address that can answer \"is a family room free on this date\", your software person can connect it as a request made during the call. Without that, the honest design is request first, confirm after.",
        },
        {
          kind: "table",
          caption: "A simple split of the work between agent and front desk",
          head: ["Step", "Who", "When"],
          rows: [
            ["Dates, guests, room type, special needs", "Agent", "On the call"],
            ["Check the register, hold the room", "Front desk", "Start of the next shift, or at once for tonight"],
            ["Confirm to the guest", "Front desk", "By the time the agent promised"],
            ["Reminder with directions", "WhatsApp message, then a call", "The day before arrival"],
          ],
        },
        {
          kind: "p",
          text: "The last row works without extra set-up of fields, because the arrival date is written down as a true date from the start. The [reminder](/jobs/reminders) counts back from it. Ask for that message to carry your map link and check-in time.",
        },
      ],
    },
    {
      id: "identity",
      heading: "Tell guests about ID on the phone, not at the counter",
      blocks: [
        {
          kind: "p",
          text: "For foreign guests the duty is fixed by national rules. Under rule 17 of the Immigration and Foreigners Rules, 2025, whoever runs the accommodation must have each foreign guest, including an Overseas Citizen of India cardholder, give their particulars and sign on arrival. The details go to the Registration Officer electronically in Form III within twenty-four hours, and departure details within twenty-four hours of leaving. You keep the record for at least a year. Homestays, hostels, lodges and paying guest houses are covered as well.",
        },
        {
          kind: "p",
          text: "That rule is about foreign guests. For Indian guests we have no single rule to point you to, so ask your local police station what it expects you to check, and write the answer down for the agent.",
        },
        {
          kind: "note",
          title: "Collect the document at the desk, not on the call",
          text: "The agent should say which ID to carry and stop there. Do not have it ask for a passport or Aadhaar number by phone. The form needs the guest in front of you to sign.",
        },
      ],
    },
    {
      id: "groups",
      heading: "Wedding blocks, refunds and angry guests",
      blocks: [
        {
          kind: "p",
          text: "These belong to the manager. A wedding block is a negotiation. A refund depends on your policy and on who took the money. A guest with no hot water wants an apology with a name attached. Script one line for each, then a transfer in the hours the manager takes calls, and a call back outside them. A small lodge where the owner lives downstairs and enjoys the phone may not need any of this.",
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
  updated: "2026-12-23",
  related: ["/jobs/receptionist", "/jobs/reminders", "/industries/restaurants"],
  closing: "Answer the guest who rings from the train",
};
