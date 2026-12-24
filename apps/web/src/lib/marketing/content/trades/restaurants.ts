import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "restaurants",
  vertical: "restaurant",
  name: "Restaurants",
  title: "AI phone agent for restaurants: orders and table bookings",
  description:
    "Phone orders, table requests and catering calls at dinner rush: what a phone agent can take, how it reads an order back, and what your kitchen must confirm.",
  heading: "AI phone agent for restaurants",
  answer: "It takes phone orders and table requests for your staff to confirm.",
  sections: [
    {
      id: "the-rush",
      heading: "Calls it handles",
      blocks: [
        {
          kind: "table",
          caption: "Four kinds of restaurant call",
          head: ["Call", "What it writes down", "Who finishes it"],
          rows: [
            ["Are you open? Do you have parking?", "Nothing", "The agent, from your facts"],
            ["Takeaway order", "Dishes, count, spice, name, pickup time", "The kitchen accepts it"],
            ["Table for tonight", "People, time, name, high chair or cake", "Your floor manager confirms it"],
            ["Catering for a function", "Date, place, head count, veg or non-veg", "The owner calls back"],
          ],
        },
        {
          kind: "p",
          text: "The agent does not know how full the room is or how long the kitchen is taking.",
        },
      ],
    },
    {
      id: "sample-order",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "An example takeaway call to a family restaurant in Vijayawada, written out in English.",
          lines: [
            { who: "Agent", says: "Spice Route Kitchen. Takeaway, delivery or a table?" },
            { who: "Caller", says: "Takeaway. Two chicken biryani and one veg, all full, and one paneer sixty five. No, make it two." },
            { who: "Agent", says: "So that's two full chicken biryani, one full veg biryani, and two paneer sixty five. Right?" },
            { who: "Caller", says: "Right. How long?" },
            { who: "Agent", says: "The counter will confirm the time. What name shall I put?" },
            { who: "Caller", says: "Harish. I'm ten minutes away." },
            { who: "Agent", says: "Harish, ten minutes away. The counter will call this number if anything has run out." },
          ],
        },
        {
          kind: "p",
          text: "Make reading the order back a step in your script.",
        },
      ],
    },
    {
      id: "tables",
      heading: "Bookings",
      blocks: [
        {
          kind: "p",
          text: "Do not connect Google Calendar for ordinary tables. A slot is either free or taken, so the first booking at 8 pm would block 8 pm for all your other tables. A calendar does suit a single party hall. Table requests can go to a Google Sheet at the counter, or to your team as an alert.",
        },
        {
          kind: "note",
          title: "When a dish runs out",
          text: "The agent knows only what you told it. Decide who edits the facts, or have the agent say that the counter will call if something is finished.",
        },
      ],
    },
    {
      id: "service-charge",
      heading: "Service charge",
      blocks: [
        {
          kind: "p",
          text: "The Central Consumer Protection Authority's guidelines of 4 July 2022 say that a hotel or restaurant may not add a service charge to the bill by default, may not collect it under another name, and must tell people it is voluntary. The Delhi High Court dismissed the restaurant associations' challenge on 28 March 2025 and held the guidelines valid.",
        },
        {
          kind: "p",
          text: "The argument may not be over in the courts, so ask your accountant where it stands today.",
        },
      ],
    },
    {
      id: "advance",
      heading: "Party orders and advances",
      blocks: [
        {
          kind: "p",
          text: "For parties and catering, the agent takes the date, head count and area, and offers a time for the owner to call. If you take an advance, it can send a payment link on WhatsApp during the call.",
        },
        {
          kind: "list",
          items: [
            "The link comes from your own Razorpay account and the money goes straight to you.",
            "You set the amount, or a smallest and largest amount. Outside that the agent cannot send a link.",
            "It asks first whether it may send a WhatsApp message to that number.",
            "A link sent is not a payment made. Check Razorpay before you start cooking.",
          ],
        },
      ],
    },
    {
      id: "honest-fit",
      heading: "Who it suits",
      blocks: [
        {
          kind: "p",
          text: "It suits a restaurant with a steady menu and regular phone orders. It does not suit a menu that changes daily, unless someone updates the facts.",
        },
        {
          kind: "p",
          text: "Keep your number and forward only the calls the counter does not reach. A three-minute order is six half-minute steps, so with {{voice}} at {{price}}, you can work out the cost of one order.",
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
  updated: "2026-12-24",
  related: ["/jobs/receptionist", "/integrations", "/industries/hotels"],
  closing: "Try it for your restaurant",
};
