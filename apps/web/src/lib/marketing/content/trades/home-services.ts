import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "home-services",
  vertical: "local_services",
  name: "Home services",
  title: "AI phone agent for home services and repair visits",
  description:
    "For AC, plumbing, electrical and appliance repair: how a phone agent books a visit, checks the area, states the visit charge and calls back missed jobs.",
  heading: "Book the repair visit while your hands are full",
  answer:
    "A phone agent for a repair or home service business picks up when you are on a ladder or a bike. It asks what has broken, which area the house is in and when somebody will be home, tells the caller your visit charge, and books the technician's time. It does not guess the fault or the repair cost. You arrive knowing the job.",
  sections: [
    {
      id: "the-missed-job",
      heading: "The person who can fix it is the person who cannot answer",
      blocks: [
        {
          kind: "p",
          text: "In most small repair businesses, one phone does everything and it is in the technician's pocket. A customer with water on the kitchen floor will not leave a message. They ring the next number on the list. Unlike a clinic or a school, you rarely get a second chance, because by evening the tap is mended.",
        },
        {
          kind: "p",
          text: "So cover the missed call before anything else. Forward your number to the agent for when you do not pick up. If a call to the agent's own line fails to connect, it can [ring that person back five minutes later](/jobs/missed-call-call-back), once.",
        },
      ],
    },
    {
      id: "five-things",
      heading: "What to settle on the phone so nobody rides across town for nothing",
      blocks: [
        {
          kind: "table",
          caption: "Questions that save a wasted trip",
          head: ["Ask", "Because"],
          rows: [
            ["Which area, and a landmark?", "You may not go there, or not today"],
            ["What is it doing, and since when?", "Not cooling and not switching on need different parts"],
            ["Which make, and roughly how old?", "Some makes you do not touch, and some are under the company's warranty"],
            ["Which floor, and is there a lift?", "A washing machine on the third floor needs two people"],
            ["Who will be home, and until when?", "A locked door is the most common failed visit"],
            ["Is the visit charge all right?", "Better a no on the phone than an argument at the gate"],
          ],
        },
        {
          kind: "p",
          text: "Six questions are plenty. If the caller has already answered one while explaining, the agent should not ask it again, so tell it which ones matter most to you and let it leave the rest.",
        },
      ],
    },
    {
      id: "sample-call",
      heading: "An AC that is running but not cooling",
      blocks: [
        {
          kind: "script",
          caption: "An example call to an appliance repair business in Hyderabad, written out in English. The caller wants a price, and the first time offered does not suit.",
          lines: [
            { who: "Agent", says: "CoolCare Services, hello. What needs fixing?" },
            { who: "Caller", says: "AC is on but no cooling. How much for gas filling?" },
            { who: "Agent", says: "It may not be the gas, so the technician checks first. The visit is 400 rupees, and he tells you the cost before he starts. Is that all right?" },
            { who: "Caller", says: "Okay. Can he come today?" },
            { who: "Agent", says: "Which area are you in?" },
            { who: "Caller", says: "Miyapur, near the metro." },
            { who: "Agent", says: "We cover Miyapur. The next free time is 5 this evening." },
            { who: "Caller", says: "I reach home at 6:30." },
            { who: "Agent", says: "Then today won't work. Tomorrow at 10, or at 6 in the evening?" },
            { who: "Caller", says: "Tomorrow 6. It's a split AC, five years old." },
            { who: "Agent", says: "Booked for 6 tomorrow evening. Please keep the space under the indoor unit clear. Which flat is it?" },
            { who: "Caller", says: "402, Lakshmi Towers." },
          ],
        },
        {
          kind: "p",
          text: "Everything the agent said about money was one fixed charge and one promise about how you work. Write your own version of that sentence with care. It is the line customers will repeat back to your technician.",
        },
      ],
    },
    {
      id: "diary",
      heading: "Setting up the diary for one technician, or for four",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Working alone", body: "Connect your own Google Calendar. Put your lunch and your personal work in it too, since the agent treats anything there as busy." },
            { title: "Leave room for the road", body: "If a job takes an hour, book ninety minutes. The agent does not know that Miyapur and LB Nagar are at opposite ends of the city." },
            { title: "Two trades", body: "Give plumbing and electrical a line each, and each line its own calendar." },
            { title: "Several people doing the same work", body: "Skip the calendar. One shared diary would stop at the first booking for each hour. Let the agent note a morning or evening wish and let your office send whoever is nearest." },
          ],
        },
        {
          kind: "p",
          text: "Changes need you. The agent can tell you that a customer wants another day, but it does not shift a booking already in the diary.",
        },
      ],
    },
    {
      id: "danger",
      heading: "Gas, sparks and water near a switchboard",
      blocks: [
        {
          kind: "p",
          text: "Now and then the call is not a repair. It is a smell of gas or a person who had a shock. Nobody should be asked for a landmark then. Put the emergency numbers you want used in the agent's facts, and say in your script that a caller in danger is told to ring them at once. Do not ask the agent to talk anyone through a fix. Neither the agent nor you can see the wiring from where you are.",
        },
      ],
    },
    {
      id: "more-work",
      heading: "Two quiet ways to get the second job",
      blocks: [
        {
          kind: "list",
          items: [
            "If you pay for enquiries on IndiaMART, connect it, and the agent can ring a buyer who wrote to you directly. Leads you bought there, and people who only viewed your catalogue, are saved but not called.",
            "Before summer, call last year's AC customers from your own bill book. They know you, so it is a short call. Say plainly who you are and when you last came.",
          ],
        },
        {
          kind: "p",
          text: "And when is a person better? If you get five calls a day and your brother can answer them, let him. The agent begins to pay when calls arrive while every hand is busy. Your customers keep dialling the number on your card, because the phone you have now can [forward to the agent](/jobs/receptionist).",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/jobs/missed-call-call-back", "/jobs/receptionist", "/pricing"],
  closing: "Finish the job in front of you and still win the next one",
};
