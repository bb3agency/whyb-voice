import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "ai-receptionist-for-small-business",
  title: "AI receptionist for a small business in India",
  description:
    "What an AI receptionist can and cannot do on a small business phone, what to write down first, how it passes a caller to you, and how to try one.",
  heading: "An AI receptionist on a small business phone, honestly described",
  answer:
    "An AI receptionist picks up when you cannot, answers from the prices, hours and rules you gave it, takes the caller's details and passes the call to you when a person is needed. It suits a shop or clinic that loses calls while serving people. It cannot see your counter, bend a price or calm every caller.",
  sections: [
    {
      id: "limits",
      heading: "What it can take off you, and what it cannot",
      blocks: [
        {
          kind: "table",
          caption: "Ordinary calls to a small business",
          head: ["The caller says", "Can the agent deal with it?"],
          rows: [
            ["“Are you open on Sunday? Where are you exactly?”", "Yes, once you have written it down"],
            ["“How much is it?”", "Yes, for prices that are fixed. For the rest it says what the price depends on"],
            ["“Do you have it in stock right now?”", "Only if it is connected to your own stock system. Otherwise it takes the item and offers a call back"],
            ["“I want to come tomorrow at four.”", "Yes. With your Google Calendar connected it books a free slot. Without it, it notes the time for you to confirm"],
            ["“Is my order ready?”", "Not from memory. It needs your system, or you"],
            ["“Give me a discount.”", "It repeats your rule on discounts. It does not make one up"],
            ["“Your man did bad work. Get me the owner.”", "It passes the call to you, or books a call back"],
            ["Someone is in danger or badly ill", "No. Tell callers which number to ring, and make that the first thing the agent knows"],
          ],
        },
      ],
    },
    {
      id: "your-phone-first",
      heading: "Your own phone can still ring first",
      blocks: [
        {
          kind: "p",
          text: "Few owners want a machine to answer everything. You can set your present number to forward only the calls you do not pick up. Your phone rings for about 20 seconds unless you choose another time, and then the call moves to the agent. Your customers go on dialling the number on your board.",
        },
        {
          kind: "p",
          text: "The forwarding is switched on from your own phone or by your operator, not by us. We show you the code to dial and make a short test call to prove that it works. Sending all calls to the agent is also possible, for a holiday or a day at a wedding.",
        },
      ],
    },
    {
      id: "sample",
      heading: "A call from start to finish",
      blocks: [
        {
          kind: "script",
          caption: "Example only: a paint and hardware shop, 1.40 pm, the owner is loading a van",
          lines: [
            { who: "Agent", says: "Good afternoon, paint and hardware shop. What do you need?" },
            { who: "Caller", says: "Do you mix colours? I have a shade number." },
            { who: "Agent", says: "Yes, we mix on the machine here and it takes about half an hour. How many litres do you want?" },
            { who: "Caller", says: "Forty. I am a contractor. Will you give me credit till month end?" },
            { who: "Agent", says: "Credit is for the owner to decide. Shall I put you through to him?" },
            { who: "Caller", says: "Yes, please." },
            { who: "Agent", says: "(rings the owner, who does not pick up) Nobody is free just now. Would you like a call back, or shall I take a message?" },
            { who: "Caller", says: "Ask him to call after three. My name is Srinivas." },
            { who: "Agent", says: "After three today, Srinivas, about forty litres and credit till month end. Thank you." },
          ],
        },
        {
          kind: "p",
          text: "When the van is loaded, the owner finds one entry: Srinivas, contractor, forty litres, wants credit, call after three. The recording is there too, if he wants to hear how it was said.",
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
            { title: "You choose who may be rung", body: "Pick people from your business contacts, up to ten, and put them in order. Each can have their own hours." },
            { title: "The agent decides when", body: "It hands over when a caller asks for a person, is upset, or raises money, a complaint or safety that you gave it no answer for. You can write your own rule. Not knowing a small fact is no reason to ring you." },
            { title: "It rings one phone", body: "The first person on the list who is switched on and within their hours. It does not ring everyone in turn, so put the one who really picks up on top." },
            { title: "If nobody answers, the caller comes back", body: "They return to the same agent on the same call. It says nobody is free and offers a call back or a message, as in the call above." },
            { title: "If they hang up while it rings", body: "A call back is booked for them in calling hours, where their number is known, and it appears in your list." },
          ],
        },
        {
          kind: "note",
          title: "Two things that catch people out",
          text: "The person who picks up is normally not told first what the call is about, so begin with “how can I help?”. And the phone that forwards to the agent cannot be the phone the agent rings, or the call would go round in a circle. Use a second mobile.",
        },
        {
          kind: "p",
          text: "Outside your people's hours nobody's mobile is rung at all. Callers are offered a call back. If your opening hours are blank, we put no caller through at any time, so fill them in.",
        },
      ],
    },
    {
      id: "call-backs",
      heading: "Who makes the call back",
      blocks: [
        {
          kind: "p",
          text: "The agent does, at the time the caller asked for, between 9 am and 9 pm. It is told what was said on the first call. If the matter needs you, like the credit question above, ring the person yourself before that time and cancel the booked call on the Call-backs page. A call back that could not go out shows its reason there. After two hours of trying, unless you set another limit, it ends as “Ran out of time”, and it is yours to make.",
        },
      ],
    },
    {
      id: "prepare",
      heading: "An hour of writing before you start",
      blocks: [
        {
          kind: "list",
          items: [
            "The twenty questions people ask you most, with the answers as you would say them.",
            "Prices you are happy to have quoted, and the ones that must wait for you.",
            "Areas you serve, opening hours, weekly holiday, and the landmark near your door.",
            "Three or four things you want from each caller. More than that and people get tired.",
            "What it must not say: discounts, delivery promises, medical or legal advice.",
            "For a phone number through us, the owner's PAN card and a GST, Udyam or incorporation certificate.",
          ],
        },
        {
          kind: "p",
          text: "Pip, the assistant in your dashboard, turns those notes into the agent's script. Read it aloud once. If a line sounds unlike you, change it.",
        },
      ],
    },
    {
      id: "try",
      heading: "Try it on yourself before your customers",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Open an account", body: "It starts with a short free trial. The trial makes test calls to your own phone from a number we share. It does not answer your business line." },
            { title: "Be a difficult customer", body: "Ask for a discount. Change your mind halfway. Mumble. Ask if it is a machine, and it will tell you the truth." },
            { title: "Correct what you heard", body: "Most early faults are missing facts, not bad speech. Add them and call again." },
            { title: "Go live on missed calls only", body: "Add credit, take a number, and forward the calls you do not pick up. Read each call's summary for the first week." },
          ],
        },
        {
          kind: "p",
          text: "Talk time is {{price.clear}} with {{voice.clear}} and a number is {{price.number}}. If you get only a handful of calls a day and answer them all, you do not need this yet.",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/jobs/receptionist", "/jobs/missed-call-call-back", "/guides/ivr-vs-ai-phone-agent", "/business-types"],
  closing: "Give it the calls you miss, and hear for yourself how it does",
};
