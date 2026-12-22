import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "restaurants",
  vertical: "restaurant",
  name: "Restaurants",
  title: "AI phone agent for restaurants: orders and table bookings",
  description:
    "Phone orders, table requests and catering calls at dinner rush: what a phone agent can take, how it reads an order back, and what your kitchen must confirm.",
  heading: "Phone orders and table bookings while the kitchen is at full stretch",
  answer:
    "A phone agent for a restaurant answers during the dinner rush, takes a takeaway or delivery order dish by dish, reads it back, and notes table requests with the time and number of people. Your counter gets the order in writing. It does not know how full the room is or how long the kitchen is running, so your staff confirm tables and timing.",
  sections: [
    {
      id: "the-rush",
      heading: "Eight o'clock on a Saturday is the whole problem",
      blocks: [
        {
          kind: "p",
          text: "A restaurant's calls do not spread across the day. They land in two short bursts, just when the cashier has a queue and the exhaust fan makes it hard to hear. A regular who wants four biryanis will try twice, then open a delivery app and may not ring you next time.",
        },
        {
          kind: "table",
          caption: "Four kinds of restaurant call and how long each really needs",
          head: ["Call", "What must be written down", "Can the agent finish it?"],
          rows: [
            ["Are you open? Do you have parking?", "Nothing", "Yes, from your facts"],
            ["Takeaway order", "Dishes, count, spice, name, pickup time", "It takes the order. The kitchen accepts it"],
            ["Table for tonight", "People, time, name, high chair or cake", "It takes the request. Your floor confirms it"],
            ["Catering for a function", "Date, place, head count, veg or non-veg", "No. It takes the details and the owner rings"],
          ],
        },
      ],
    },
    {
      id: "sample-order",
      heading: "An order needs reading back, every time",
      blocks: [
        {
          kind: "script",
          caption: "An example takeaway call to a family restaurant in Vijayawada, written out in English. Short lines, because the caller is hungry.",
          lines: [
            { who: "Agent", says: "Spice Route Kitchen. Takeaway, delivery or a table?" },
            { who: "Caller", says: "Takeaway. Two chicken biryani, one veg." },
            { who: "Agent", says: "Two chicken, one veg. Full or half plates?" },
            { who: "Caller", says: "Full. And one paneer sixty five. No, make it two." },
            { who: "Agent", says: "Two paneer sixty five. Anything to drink?" },
            { who: "Caller", says: "No. Less spicy for the veg one, it is for my mother." },
            { who: "Agent", says: "So that's two full chicken biryani, one full veg biryani less spicy, and two paneer sixty five. Right?" },
            { who: "Caller", says: "Right. How long?" },
            { who: "Agent", says: "The counter will confirm the time. What name shall I put?" },
            { who: "Caller", says: "Harish. I'm ten minutes away." },
            { who: "Agent", says: "Harish, ten minutes away. The counter will call this number if anything has run out." },
          ],
        },
        {
          kind: "p",
          text: "The change from one to two in the middle is normal, and it is why the read-back is not optional. Write that into the script as a step of its own. Also write how people really say your dishes, including the short names, because a menu card and a caller seldom agree.",
        },
      ],
    },
    {
      id: "tables",
      heading: "Tables: take the request, do not promise the table",
      blocks: [
        {
          kind: "p",
          text: "Our agent can book into Google Calendar, and for a restaurant floor you should not use it. A calendar slot is either free or taken. The first couple to book 8 pm would block 8 pm for the other nineteen tables. It does suit one thing you have only one of, such as a party hall or a private room.",
        },
        {
          kind: "p",
          text: "For ordinary tables, have the agent say that the restaurant will confirm. Then choose how your floor manager sees requests: a row in a Google Sheet kept open at the counter, or an alert to the team. On a quiet Tuesday the reply takes a minute. On a Saturday, let the agent give your rule in plain words, for example that tables are held for fifteen minutes and groups above eight should ring before noon.",
        },
        {
          kind: "note",
          title: "When the biryani is over",
          text: "The agent knows only what you told it. Decide who edits the facts when a dish runs out, or tell the agent never to promise a dish and to say the counter will ring if something is finished.",
        },
      ],
    },
    {
      id: "service-charge",
      heading: "Give a straight answer on service charge",
      blocks: [
        {
          kind: "p",
          text: "Callers booking for a group do ask. The Central Consumer Protection Authority's guidelines of 4 July 2022 say that a hotel or restaurant may not add a service charge to the bill by default, may not collect it under another name, and must tell people it is voluntary. The Delhi High Court dismissed the restaurant associations' challenge on 28 March 2025 and held the guidelines valid. The argument may not be over in the courts, so ask your accountant where it stands today. Whatever you do at the till, the agent should say the same thing on the phone.",
        },
      ],
    },
    {
      id: "advance",
      heading: "Party orders and catering: get the advance in writing",
      blocks: [
        {
          kind: "p",
          text: "A birthday order for thirty is worth more than the whole evening's takeaway, and it deserves the owner. The agent should collect the date, head count and area, then offer a time for the owner to ring. If you take a fixed advance, say 1,000 rupees to hold the party room, the agent can send a payment link on WhatsApp during the call.",
        },
        {
          kind: "list",
          items: [
            "The link comes from your own Razorpay account and the money goes straight to you.",
            "You set the amount, or a smallest and largest amount. Outside that the agent cannot send a link.",
            "It asks first whether it may send a WhatsApp message to that number.",
            "Sending a link is not the same as being paid. Check Razorpay before you buy the chicken.",
          ],
        },
      ],
    },
    {
      id: "honest-fit",
      heading: "Is it worth it for you?",
      blocks: [
        {
          kind: "p",
          text: "If people mostly walk in, no. If your menu changes daily and nobody will keep the facts current, also no. It helps a place with a steady menu, real phone orders and a cashier who cannot stop. Try it as the second to pick up: keep your number, and forward only the calls the counter does not reach. A three minute order is six half-minute steps, so with {{voice.clear}} at {{price.clear}} you can set the cost against one plate.",
        },
      ],
    },
  ],
  sources: [
    {
      label: "Delhi High Court, National Restaurant Association of India v. Union of India, 28 March 2025 (quotes the 2022 service charge guidelines)",
      href: "https://delhihighcourt.nic.in/app/showFileJudgment/PMS28032025CW106832022_170351.txt",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/jobs/receptionist", "/integrations", "/industries/hotels"],
  closing: "Take the order that would have gone to an app",
};
