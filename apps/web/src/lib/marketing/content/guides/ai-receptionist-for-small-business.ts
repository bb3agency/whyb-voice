import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "ai-receptionist-for-small-business",
  title: "AI receptionist for a small business in India",
  description:
    "What an AI receptionist can and cannot do on a small business phone, what to write down first, how it passes a caller to you, and how to try one.",
  heading: "AI receptionist for a small business",
  answer:
    "An AI receptionist picks up when you cannot and answers from the prices, hours and rules you gave it. It takes the caller's details and passes the call to you when a person is needed. It suits a shop or clinic that loses calls while serving people.",
  sections: [
    {
      id: "limits",
      heading: "What it can answer",
      blocks: [
        {
          kind: "table",
          caption: "Common calls to a small business",
          head: ["The caller says", "Can the agent deal with it?"],
          rows: [
            ["“Are you open on Sunday? Where are you?”", "Yes, once you have written it down"],
            ["“How much is it?”", "Yes, for prices that are fixed. For the rest it says what the price depends on"],
            ["“Do you have it in stock right now?”", "Only if it is connected to your own stock system. Otherwise it offers a call back"],
            ["“I want to come tomorrow at four.”", "Yes. With your Google Calendar connected it books a free slot. Otherwise it notes the time for you to confirm"],
            ["“Your man did bad work. Get me the owner.”", "It passes the call to you, or books a call back"],
            ["Someone is in danger or badly ill", "No. Tell callers which number to call, and make that the first thing the agent knows"],
          ],
        },
      ],
    },
    {
      id: "your-phone-first",
      heading: "Your phone can ring first",
      blocks: [
        {
          kind: "p",
          text: "You can forward only the calls you do not pick up. Your phone rings for about 20 seconds unless you choose another time, and then the call moves to the agent. Customers keep using the number they know.",
        },
        {
          kind: "p",
          text: "You or your operator switch the forwarding on. We show you the code and make a test call.",
        },
      ],
    },
    {
      id: "sample",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "Example only: a paint and hardware shop, 1.40 pm, the owner is loading a van",
          lines: [
            { who: "Agent", says: "Good afternoon, paint and hardware shop. What do you need?" },
            { who: "Caller", says: "I need forty litres of paint. I am a contractor. Will you give me credit till month end?" },
            { who: "Agent", says: "Credit is for the owner to decide. Shall I put you through to him?" },
            { who: "Caller", says: "Yes, please." },
            { who: "Agent", says: "(calls the owner, who does not pick up) Nobody is free just now. Would you like a call back, or shall I take a message?" },
            { who: "Caller", says: "Ask him to call after three. My name is Srinivas." },
            { who: "Agent", says: "After three today, Srinivas, about forty litres and credit. Thank you." },
          ],
        },
      ],
    },
    {
      id: "handing-over",
      heading: "How a caller reaches a person",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "You choose who may be called", body: "Pick up to ten people from your business contacts and put them in order. Each can have their own hours." },
            { title: "The agent decides when", body: "It hands over when a caller asks for a person, is upset, or raises money, a complaint or safety that you gave it no answer for." },
            { title: "It calls one phone", body: "The first person on the list who is switched on and within their hours. It does not try everyone in turn." },
            { title: "If nobody answers, the caller comes back", body: "They return to the same agent on the same call." },
            { title: "If they hang up while it rings", body: "A call back is booked for them in calling hours, where their number is known, and it appears in your list." },
          ],
        },
        {
          kind: "note",
          title: "Before you switch it on",
          text: "The person who picks up is normally not told first what the call is about, so begin with “how can I help?”. Use a second mobile for these calls. The phone that forwards to the agent cannot be the phone the agent calls.",
        },
        {
          kind: "p",
          text: "Outside your people's hours nobody's mobile is called, and callers are offered a call back. If your opening hours are blank, we put no caller through at any time, so fill them in.",
        },
      ],
    },
    {
      id: "call-backs",
      heading: "Who makes the call back",
      blocks: [
        {
          kind: "p",
          text: "The agent does, at the time the caller asked for, between 9 am and 9 pm. If the matter needs you, call the person yourself first and cancel the booked call on the Call-backs page.",
        },
        {
          kind: "p",
          text: "A call back that could not go out shows its reason there. After two hours of trying, unless you set another limit, it ends as “Ran out of time”, and it is yours to make.",
        },
      ],
    },
    {
      id: "prepare",
      heading: "What to write down first",
      blocks: [
        {
          kind: "list",
          items: [
            "The twenty questions people ask you most, with your answers.",
            "Prices it may quote, and the ones that must wait for you.",
            "Areas you serve, opening hours, weekly holiday, and the landmark near your door.",
            "Three or four things you want from each caller.",
            "What it must not say: discounts, delivery promises, medical or legal advice.",
            "For a phone number through us, the owner's PAN card and a GST, Udyam or incorporation certificate.",
          ],
        },
      ],
    },
    {
      id: "try",
      heading: "How to try it",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Open an account", body: "It starts with a short free trial. The trial makes test calls to your own phone from a number we share. It does not answer your business line." },
            { title: "Test it hard", body: "Ask for a discount. Change your mind halfway. Ask if it is a machine, and it will tell you the truth." },
            { title: "Correct what you heard", body: "Most early faults are missing facts, so add them and call again." },
            { title: "Start with missed calls", body: "Add credit, take a number, and forward the calls you do not pick up. Read each call's summary for the first week." },
          ],
        },
        {
          kind: "p",
          text: "With {{voice}} talk time is {{price}}, and a number is {{price.number}}. If you get only a handful of calls a day and answer them all, you do not need this yet.",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/jobs/receptionist", "/jobs/missed-call-call-back", "/guides/ivr-vs-ai-phone-agent", "/business-types"],
  closing: "Try it on your own phone",
};
