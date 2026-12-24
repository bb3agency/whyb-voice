import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "ai-calling-agent-price-in-india",
  title: "AI calling agent price in India: what you really pay",
  description:
    "The parts that make up the price of an AI calling agent in India, how rounding changes the bill, questions to ask any seller, and one month worked out.",
  heading: "AI calling agent price in India",
  answer:
    "Most of the price is talk time, charged by the minute. With us talk time is {{price}} and a phone number is {{price.number}}. There is no set-up fee, and there is {{plan}}.",
  sections: [
    {
      id: "parts",
      heading: "What makes up the price",
      blocks: [
        {
          kind: "table",
          caption: "Each part of the price, and our answer to it",
          head: ["Part", "What to find out", "Our answer"],
          rows: [
            ["Talk time", "The rate for a minute, and whether a better voice costs more", "The price above. Our [pricing page](/pricing) has both voices"],
            ["Rounding", "Whether a 40-second call counts as 40 seconds or a full minute", "Counted in 30-second steps, rounded up"],
            ["Unanswered calls", "Whether ringing, busy and switched-off numbers are charged", "Free"],
            ["Phone number", "The rent for each number, and who holds it", "{{price.number}} for each number, taken from your credit"],
            ["Set-up", "Any one-time fee before the first call", "None"],
            ["Monthly plan", "Any fee you pay in a month with no calls", "There is {{plan}}"],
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
      heading: "How rounding changes the bill",
      blocks: [
        {
          kind: "p",
          text: "This is one month at a made-up service business. Only the counting changes.",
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
          text: "We count in 30-second steps. Counting to the second would cost you less, and we do not do that. A low rate with whole-minute counting can cost more than a higher rate with small steps, so ask for both numbers together.",
        },
      ],
    },
    {
      id: "worked-month",
      heading: "A month, worked out",
      blocks: [
        {
          kind: "list",
          items: [
            "Talk time: 935 minutes with {{voice}} come to {{month.talk}}.",
            "One phone number: {{price.number}}.",
            "The 70 calls nobody picked up: nothing.",
            "Set-up and GST: nothing. And {{plan}}.",
            "The month altogether: {{month.total}}.",
          ],
        },
        {
          kind: "p",
          text: "The rate is the same whichever pack you buy, and unspent credit carries into the next month. The [pricing page](/pricing#worked-month) shows a bigger month.",
        },
        {
          kind: "note",
          title: "Estimate your own minutes",
          text: "Count the answered calls in last week's call log. Multiply by two minutes, then by four. It is a rough figure.",
        },
      ],
    },
    {
      id: "surprises",
      heading: "What can raise the bill",
      blocks: [
        {
          kind: "list",
          items: [
            "Calls passed to your staff. The call is still running on the line, so its minutes count until it ends.",
            "Long calls. An agent that asks nine questions costs more than one that asks four.",
            "A dearer language model. If you pick one other than the standard one, the difference is added to the minutes that used it.",
            "Extra help from Pip, the assistant in your dashboard. A monthly amount is included. Past it, we ask first, and nothing is taken unless you accept.",
          ],
        },
        {
          kind: "p",
          text: "You pay in advance. When the credit runs out, outgoing calls stop and your agents stop answering too, so watch the low-credit email or turn on automatic recharge. The pricing page also says how long credit lasts after you buy it. If a fault on our side ends a call before the agent has spoken, that call is not charged.",
        },
      ],
    },
    {
      id: "ask",
      heading: "Questions to ask any seller",
      blocks: [
        {
          kind: "list",
          items: [
            "What would a month of about 900 minutes cost, with everything in it?",
            "Is there a smallest monthly bill, or a contract length?",
            "Who owns the phone number if I leave?",
            "Is unused money returned, carried forward or lost, and after how long?",
            "Can I set a limit that the bill cannot cross?",
          ],
        },
        {
          kind: "p",
          text: "Get the answers in writing. Our refund rules are [published in full](/legal/refunds#refundable).",
        },
      ],
    },
    {
      id: "not-worth-it",
      heading: "When you do not need one",
      blocks: [
        {
          kind: "p",
          text: "If five people call you in a day and you answer all five, keep your money. An agent helps when calls come while you are with a customer, after closing, or several at once. To compare it with a salary, put your own calls into the [cost calculator](/roi).",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/pricing", "/guides/ai-telecaller-vs-hiring-a-telecaller", "/roi"],
  closing: "Try it on your own phone",
};
