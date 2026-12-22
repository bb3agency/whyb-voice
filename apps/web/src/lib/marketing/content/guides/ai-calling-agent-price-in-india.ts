import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "ai-calling-agent-price-in-india",
  title: "AI calling agent price in India: what you really pay",
  description:
    "The parts that make up the price of an AI calling agent in India, how rounding changes the bill, questions to ask any seller, and one month worked out.",
  heading: "What an AI calling agent costs in India, part by part",
  answer:
    "Most of the price is talk time, charged by the minute. Around it sit a phone number's rent, any set-up fee, any monthly plan, tax, and the way each call is rounded. With us talk time starts at {{price.clear}}, a number is {{price.number}}, and there is no set-up fee and no monthly plan fee.",
  sections: [
    {
      id: "parts",
      heading: "Seven things make up the price",
      blocks: [
        {
          kind: "p",
          text: "A per-minute rate alone does not tell you what a month will cost. Ask for all seven of these, from us or from anyone else, and write the answers side by side.",
        },
        {
          kind: "table",
          caption: "Each part of the price, and our answer to it",
          head: ["Part", "What to find out", "Our answer"],
          rows: [
            ["Talk time", "The rate for a minute, and whether a better voice costs more", "{{price.clear}} on the Clear voice, {{price.studio}} on the Studio voice"],
            ["Rounding", "Whether a 40-second call counts as 40 seconds or a full minute", "Counted in 30-second steps, rounded up"],
            ["Unanswered calls", "Whether ringing, busy and switched-off numbers are charged", "Free"],
            ["Phone number", "The rent for each number, and who holds it", "{{price.number}} for each number, taken from your credit"],
            ["Set-up", "Any one-time fee before the first call", "None"],
            ["Monthly plan", "Any fee you pay even when the phone is quiet", "None"],
            ["Tax", "Whether the quoted figure is before or after GST", "We charge no GST, so nothing is added"],
          ],
        },
        {
          kind: "p",
          text: "If your business claims GST credit, compare our figure with another seller's figure before GST. We charge none, so there is none to claim back from us.",
        },
      ],
    },
    {
      id: "rounding",
      heading: "Rounding can move the bill by a fifth",
      blocks: [
        {
          kind: "p",
          text: "Business calls are short, so the last part-minute matters. Here is one month at a made-up service business. The calls are the same in every column. Only the counting changes.",
        },
        {
          kind: "table",
          caption: "An example month, counted three ways, in minutes",
          head: ["Calls in the month", "Each one lasts", "To the second", "30-second steps", "Whole minutes"],
          rows: [
            ["180 quick questions", "40 seconds", "120", "180", "180"],
            ["220 new enquiries", "1 min 50 sec", "403", "440", "440"],
            ["60 bookings", "2 min 40 sec", "160", "180", "180"],
            ["90 calls the agent made, answered", "1 min 20 sec", "120", "135", "180"],
            ["70 calls the agent made, not answered", "No talk", "0", "0", "0"],
            ["Total", "", "803", "935", "980"],
          ],
        },
        {
          kind: "p",
          text: "Counting to the second is the kindest to you, and we do not do that. Counting whole minutes makes this month 177 minutes longer than the talk in it. A low rate with whole-minute counting can cost more than a higher rate with small steps, so ask for both numbers together.",
        },
      ],
    },
    {
      id: "worked-month",
      heading: "That month on our price",
      blocks: [
        {
          kind: "list",
          items: [
            "Talk time: 935 minutes. With {{voice.clear}} the rate is {{price.clear}}.",
            "The same 935 minutes with {{voice.studio}} are charged at {{price.studio}}.",
            "One phone number: {{price.number}}.",
            "The 70 calls nobody picked up: nothing.",
            "Set-up, monthly plan and GST: nothing.",
          ],
        },
        {
          kind: "p",
          text: "Multiply the minutes by the rate, add the number, and that is the month. The [pricing page](/pricing#worked-month) shows a bigger month already added up from today's rate card. You choose the voice for each agent, so the line your customers ring can use one and your reminder calls the other.",
        },
        {
          kind: "note",
          title: "A quick way to guess your own minutes",
          text: "Take last week's call log from your phone. Count the answered calls, multiply by two minutes, then by four. It is rough, but it is your own business and not a brochure's.",
        },
      ],
    },
    {
      id: "surprises",
      heading: "What can push our bill up",
      blocks: [
        {
          kind: "list",
          items: [
            "Calls passed to your staff. When the agent puts a caller through to a person, the call is still running on the line, so its minutes still count until it ends.",
            "Long calls. An agent that asks nine questions costs more than one that asks four. Keep the ones you act on.",
            "A dearer language model. There is a standard one. If you pick another, the difference is added to the minutes that used it.",
            "Extra help from Pip, the assistant in your dashboard. A monthly amount is included. Past it, we ask first, and nothing is taken unless you accept.",
          ],
        },
        {
          kind: "p",
          text: "Payment is in advance. You add credit and calls draw it down. When it runs out, outgoing calls stop and your agents stop answering too, so watch the low-credit email or turn on automatic recharge. The pricing page also says how long credit lasts after you buy it. If a fault on our side ends a call before the agent has spoken, that call is not charged.",
        },
      ],
    },
    {
      id: "ask",
      heading: "Questions to put to any seller",
      blocks: [
        {
          kind: "list",
          items: [
            "What would a month of about 900 minutes cost, with everything in it?",
            "Is there a smallest monthly bill, or a contract length?",
            "Do two calls at the same moment need a higher plan?",
            "Who owns the phone number if I leave?",
            "Are the recording, the written transcript and the summary included?",
            "Is unused money returned, carried forward or lost, and after how long?",
            "Can I set a limit that the bill cannot cross?",
          ],
        },
        {
          kind: "p",
          text: "Get the answers in writing. A seller who can only quote after a meeting may still be fair, but you cannot compare a price you have not seen. Our refund rules are [published in full](/legal/refunds#refundable).",
        },
      ],
    },
    {
      id: "not-worth-it",
      heading: "When it is not worth paying for",
      blocks: [
        {
          kind: "p",
          text: "If five people ring you in a day and you answer all five, keep your money. The number's rent and the time you spend writing down prices and answers will not come back to you. An agent starts to pay when calls come while you are with a customer, after closing, or several at once, and each one could have been a sale. If you are weighing it against a salary, the [cost calculator](/roi) lets you put in your own calls.",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/pricing", "/guides/ai-telecaller-vs-hiring-a-telecaller", "/roi"],
  closing: "Work out your own month, then hear the agent on your phone",
};
