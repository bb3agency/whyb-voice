import type { TeluguCopy } from "@/components/marketing/estate/blocks";

/**
 * THE FIVE JOB PAGES' COPY (master plan W11.3, D-1056). The slugs and labels are
 * `lib/site.JOB_PAGES`; this adds what each page says. Every sentence describes what the
 * product does, checked against the code that does it:
 *
 * - receptionist: inbound lines (`apps/api/inbound`), your existing number forwarded
 *   (`apps/api/forwarding`, D-746), answering never held by verification (D-692);
 * - missed-call call-back: `follow_ups/starters._missed_call_steps` (wait 5 minutes, one
 *   call, no retries) and the per-line switch (`line-missed-call-back`);
 * - lead call: the `call_new_leads` and `qualify_new_leads` starters, lead sources
 *   (`docs/WEBHOOKS.md` §2);
 * - campaigns: the launch check (`campaigns/service`), confirmed as no cold calling;
 * - reminders: `appointments/calls.plan` for a booking (how long before is a console setting, so
 *   the page gives no figure); `follow_ups/starters._reminders` for any other date (the day
 *   before at 10:00 and three hours later; a payment date two days before and a day later).
 *
 * `telugu` is null until the founder writes it; nothing is machine-translated.
 */
export interface JobCopy {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly heading: string;
  readonly lede: string;
  /** What happens, in order. */
  readonly runs: readonly {
    readonly title: string;
    readonly body: string;
    /** Where the reader is told more, said after the body. */
    readonly source?: { readonly href: string; readonly label: string };
  }[];
  /** What the owner decides. */
  readonly yours: readonly string[];
  readonly telugu: TeluguCopy | null;
}

export const JOBS: readonly JobCopy[] = [
  {
    slug: "receptionist",
    title: "An AI receptionist for your phone — WHYB Voice",
    description:
      "An agent that answers your business line, asks what you want asked, and writes each " +
      "caller down as a lead. How it runs and what you decide.",
    heading: "An AI receptionist for your phone",
    lede: "It answers your line, asks your questions and saves callers as leads.",
    runs: [
      {
        title: "It answers your number",
        body:
          "Use a number from us, or forward the one your customers already have. Answering does " +
          "not wait for the checks that outbound calls need.",
      },
      {
        title: "It speaks from your facts",
        body:
          "It uses the facts and documents you gave it, and all your agents share them.",
      },
      {
        title: "You get the lead",
        body:
          "Name, what they want, a good time and the details your kind of business asks for, on " +
          "your leads list with a summary of the call.",
      },
    ],
    yours: [
      "The opening line and the questions",
      "What it knows: prices, hours, places and policies",
      "The language: Telugu, Hindi or English",
      "Whether it calls back a caller you missed",
    ],
    telugu: null,
  },
  {
    slug: "missed-call-call-back",
    title: "Call back missed calls automatically — WHYB Voice",
    description:
      "When a call to your line is missed, an agent rings the caller back five minutes later, " +
      "once, inside calling hours and after every check.",
    heading: "Calls back missed calls",
    lede: "When a call to your line is missed, an agent calls back five minutes later.",
    runs: [
      {
        title: "A call is missed",
        body: "Nobody answers, the line is busy or it fails, and the call ends before anyone speaks.",
      },
      {
        title: "One call back",
        body:
          "Five minutes later the agent calls once, and does not try again. Outside 9am to 9pm " +
          "it waits for calling hours.",
      },
      {
        title: "The same checks",
        body:
          "A number on your do-not-call list is not called. The call counts toward the daily " +
          "limit on calls to one person.",
      },
    ],
    yours: [
      "On or off for each line, in one tap",
      "Which agent calls back",
      "What it says when the person answers",
    ],
    telugu: null,
  },
  {
    slug: "lead-call",
    title: "Call every new lead at once — WHYB Voice",
    description:
      "An agent calls each new lead from your website, a portal or an ad form as it arrives, " +
      "and hands the interested ones to your team.",
    heading: "Calls new leads",
    lede: "It calls website, portal and ad leads as they arrive, inside calling hours.",
    runs: [
      {
        title: "A lead arrives",
        body:
          "From a form, a portal, an ad or your own system. Each source applies its own consent " +
          "rule before anyone is called.",
      },
      {
        title: "The agent calls",
        body:
          "Straight away, after the do-not-call check. Outside calling hours, it calls when they " +
          "next open.",
      },
      {
        title: "Your team gets interested leads",
        body:
          "Set it to qualify, and each interested lead is assigned to a person and your team is " +
          "told. Someone who asks for a call back is called the next day. Someone not reached " +
          "can be sent a WhatsApp.",
      },
    ],
    yours: [
      "Which sources it calls, and with which agent",
      "What counts as interested",
      "Who gets the interested leads",
      "The WhatsApp message, if you send one",
    ],
    telugu: null,
  },
  {
    slug: "campaigns",
    title: "AI telecalling software for Indian businesses — WHYB Voice",
    description:
      "AI telecalling for your own customers and enquiries: upload the list, and an agent calls " +
      "in Telugu, Hindi or English, with do-not-call checked every time.",
    heading: "AI telecalling for your list",
    lede: "Upload your list, and the agent works through it in calling hours.",
    runs: [
      {
        title: "Confirm it is not cold calling",
        body:
          "Before it starts, someone at your business confirms that everyone on the list is your " +
          "customer, contacted you, or agreed to be called. Without that, it does not start.",
      },
      {
        title: "Check, then launch",
        body:
          "You see every reason the campaign cannot start yet. At launch the list is checked " +
          "against do-not-call, and each call is checked again as it goes out.",
      },
      {
        title: "Pause, resume or stop",
        body:
          "Do it at any time. A person not reached is tried again later, a set number of times, " +
          "and only between 9am and 9pm.",
      },
    ],
    yours: [
      "The list, and whether calls are promotional or a service to existing customers",
      "The script",
      "How many tries, and how far apart",
      "Which days it runs",
    ],
    telugu: null,
  },
  {
    slug: "reminders",
    title: "Reminder calls before a date — WHYB Voice",
    description:
      "Your agent calls each person before their booking and asks if they are coming. Other " +
      "dates, such as a payment, can get a WhatsApp first, then a call.",
    heading: "Reminder calls",
    lede: "Your agent calls before a visit or a payment date. A WhatsApp can go first.",
    runs: [
      {
        title: "Bookings are called by themselves",
        body:
          "Your agent calls each person before their booking, asks if they are coming and writes " +
          "down the answer. If they want another day, it can move the booking.",
      },
      {
        title: "Other dates: a message, then a call",
        body:
          "For another date the agent wrote down, a WhatsApp goes at 10am the day before, then a " +
          "call three hours later. For a payment date, the message goes two days before and the " +
          "call a day after it.",
      },
      {
        title: "The same checks",
        body:
          "It calls inside calling hours, after the do-not-call check. Not for insurers and " +
          "their agents:",
        source: { href: "/industries/insurance", label: "what they can do" },
      },
    ],
    yours: [
      "How long before a booking the call goes, or none at all",
      "Which other dates get a reminder",
      "The WhatsApp message",
      "Which agent calls, and what it says",
    ],
    telugu: null,
  },
];
