import { formatPayableINR } from "@/lib/numberDisplay";
import { TELECALLER } from "@/lib/roi";

import type { ContentPageCopy } from "../types";

/** The calculator's own starting figures, so the page never quotes older ones. */
const rupees = (whole: number) => formatPayableINR(`${whole}.00`);

export const page: ContentPageCopy = {
  slug: "ai-telecaller-vs-hiring-a-telecaller",
  title: "AI telecaller or hire a telecaller? Costs in India",
  description:
    "Published telecaller salary estimates for India, what one person can handle in a day, what an AI telecaller does well and badly, and when to hire.",
  heading: "AI telecaller or hire a person?",
  answer:
    "Use an AI telecaller for the first call: picking up, calling new enquiries, asking the same few questions, reminding. Hire a person for the call where money is agreed. Job sites put telecaller pay in India between about ₹16,000 and ₹22,000 a month, before the other costs of employing someone.",
  sections: [
    {
      id: "salary",
      heading: "What a telecaller is paid",
      blocks: [
        {
          kind: "table",
          caption: "Average monthly pay, as each job site estimates it. There is no official figure.",
          head: ["Published by", "For", "Pay a month"],
          rows: [
            ["Indeed, updated 28 May 2026, from 674 job adverts", "Telemarketer, all India", "₹16,337"],
            ["Indeed, same page", "Telemarketer, Hyderabad", "₹17,368"],
            ["Jooble, dated 16 December 2026", "Telecaller, all India", "₹22,134"],
          ],
        },
        {
          kind: "p",
          text: `Add incentives, PF and ESI where they apply, a phone and a desk, part of a manager's day, and training. Our [calculator](/roi) starts at ${rupees(TELECALLER.basePerAgentInr.default)} for pay and ${rupees(TELECALLER.loadedPerAgentInr.default)} with everything added. Those two are assumptions passed on from the trade, not something we measured, and you can change both.`,
        },
      ],
    },
    {
      id: "capacity",
      heading: "Calls one person can make",
      blocks: [
        {
          kind: "p",
          text: "The calculator assumes one telecaller starts at most 100 calls a day and talks for five hours of the shift.",
        },
        {
          kind: "table",
          caption: "Calls one person can handle in a day, on those two assumptions",
          head: ["Length of each call", "Calls in a day", "What limits them"],
          rows: [
            ["2 minutes", "100", "Starting the calls"],
            ["4 minutes", "75", "Hours of talking"],
            ["6 minutes", "50", "Hours of talking"],
          ],
        },
        {
          kind: "p",
          text: "Five hours of talk for 26 days is 7,800 minutes. If you can keep someone that busy, their cost for a minute of talk can come out below what an agent costs. With {{voice}} that is {{price}}. If your line brings 40 calls of two minutes a day, that is 2,080 minutes in a month. You pay the agent only for the talk.",
        },
      ],
    },
    {
      id: "side-by-side",
      heading: "What each does better",
      blocks: [
        {
          kind: "table",
          caption: "The same work, given to each",
          head: ["The work", "A telecaller", "Our agent"],
          rows: [
            ["Three people call at once", "Speaks to one", "Speaks to several at once, up to your account's limit"],
            ["An enquiry arrives while the shop is full", "Calls when free", "Calls as it arrives, between 9 am and 9 pm"],
            ["Asking the same five questions", "Can tire by evening", "Asks them on each call and fills in the same columns"],
            ["Bargaining over a price", "Better. Can read the person and decide", "Should not. It says what you told it and no more"],
            ["An angry customer", "Better. Can say sorry and fix it", "Can listen, note it, and offer a person"],
            ["Leave, or a resignation", "You find cover and train again", "Does not apply. You keep its facts up to date"],
          ],
        },
      ],
    },
    {
      id: "split",
      heading: "An example call",
      blocks: [
        {
          kind: "p",
          text: "The agent makes the first call, and your salesperson agrees the price.",
        },
        {
          kind: "script",
          caption: "Example only: a modular kitchen firm's agent calls a new website enquiry",
          lines: [
            { who: "Agent", says: "Hello, is that Mr Prasad? I am calling from the kitchen showroom. You asked about a modular kitchen on our website this morning. Is now all right?" },
            { who: "Customer", says: "Yes, tell me the price." },
            { who: "Agent", says: "It depends on the size, so may I ask two things? Is the flat ready, and do you know the length of the kitchen wall?" },
            { who: "Customer", says: "We get the keys in February. Around ten feet. Can you do it under two lakhs?" },
            { who: "Agent", says: "I cannot promise a price on the phone. Our designer Lakshmi can measure it and give you a fixed one. Would Saturday or Sunday suit you?" },
            { who: "Customer", says: "Sunday, after eleven." },
            { who: "Agent", says: "Sunday after eleven. I have noted ten feet, keys in February, and a budget of two lakhs." },
          ],
        },
      ],
    },
    {
      id: "hire",
      heading: "When to hire",
      blocks: [
        {
          kind: "list",
          items: [
            "Your calls are long and most end in a negotiation.",
            "You have enough steady work to keep someone talking most of the day.",
            "Your customers are few and know you by name.",
            "You need someone who also greets visitors, raises bills or goes to the site.",
            "Your calls are in a language our agents do not speak. They speak Telugu, Hindi and English.",
          ],
        },
        {
          kind: "p",
          text: "If you already have a telecaller, give the agent the calls that person misses: lunch, evenings, Sundays, the second caller. We refuse bought lists of strangers, and hiring someone does not change the rules on those.",
        },
      ],
    },
  ],
  sources: [
    { label: "Indeed India, telemarketer salary in India (Indeed's own estimate)", href: "https://in.indeed.com/career/telemarketer/salaries", read: "2026-12-23" },
    { label: "Jooble India, telecaller salary (Jooble's own estimate)", href: "https://in.jooble.org/salary/telecaller", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/roi", "/jobs/lead-call", "/guides/auto-dialer-vs-ai-calling-agent"],
  closing: "Try it on your own phone",
};
