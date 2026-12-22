import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "how-fast-to-call-a-new-lead",
  title: "Speed to lead: how fast to call a new enquiry",
  description:
    "Call a new enquiry while the person still has the phone in hand. What the 5-minute study really measured, and how a small team can do it.",
  heading: "How fast should you call a new lead?",
  answer:
    "As soon as it arrives, during hours when a call is welcome. The person has just asked and still remembers why. With a small team, make one person or one phone agent responsible for the first call, keep that call short, and have a fixed plan for enquiries that come in at night.",
  sections: [
    {
      id: "five-minutes",
      heading: "What the 5-minute study really says",
      blocks: [
        {
          kind: "p",
          text: "You may have read that you must call within 5 minutes. The figure comes from a [study presented in October 2007](https://www.mortech.com/hs-fs/hub/25649/file-13535879-pdf/docs/mit_study.pdf) by InsideSales.com, a company selling software for calling leads, with James Oldroyd, then at MIT. We read the write-up. This is what it covers.",
        },
        {
          kind: "table",
          caption: "The 2007 lead response study, as its own write-up describes it",
          head: ["Question", "What it says"],
          rows: [
            ["How much data", "Three years of records from six companies: over 15,000 web leads and over 100,000 call attempts"],
            ["What it found", "The odds of reaching a lead were 100 times lower at 30 minutes than at 5. The odds of the lead agreeing to a sales talk were 21 times lower."],
            ["What it left out", "Sales. It says it did not look at how many leads became customers."],
            ["Whose leads", "People who filled in a web form. The write-up does not name the six companies or mention India."],
          ],
        },
        {
          kind: "p",
          text: "So it is old, small in companies, and published by a seller of calling software. It shows that waiting made people harder to reach in those six companies. It does not prove that you will sell 21 times more. Two of the same authors wrote about slow replies in [Harvard Business Review in 2011](https://hbr.org/2011/03/the-short-life-of-online-sales-leads). Only the opening of that article is free to read, so we quote no figure from it.",
        },
        {
          kind: "p",
          text: "Your own numbers are more useful than either. For one month, write down when each enquiry came in, when you first rang, and whether they picked up.",
        },
      ],
    },
    {
      id: "small-team",
      heading: "How three people can do it",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Bring every enquiry to one place", body: "The website form, the ad form, the portal and WhatsApp should all end in one list. An enquiry in somebody's personal inbox is the one that waits until evening." },
            { title: "Name who rings first, for each hour", body: "Not \"the team\". One name for the morning, one for the afternoon, one for the day off." },
            { title: "Keep the first call under two minutes", body: "Say who you are and what they asked about, ask two or three questions, and agree the next step. The long talk can come later, from the right person." },
            { title: "Decide the second try now", body: "If nobody picks up, ring again at a different time of day. After three tries, send a message and stop." },
          ],
        },
        {
          kind: "script",
          caption: "Example of a first call, about a two-bedroom flat",
          lines: [
            { who: "Caller from your office", says: "Hello, is that Ravi? This is Sita from Lakshmi Homes. You asked about the two-bedroom flat in Kompally a few minutes ago. Can you talk now?" },
            { who: "Ravi", says: "Yes, tell me. What is the price?" },
            { who: "Caller from your office", says: "It starts at 62 lakhs. Is that near what you had in mind?" },
            { who: "Ravi", says: "A little high, but I would like to see it." },
            { who: "Caller from your office", says: "Would Saturday morning or Sunday evening suit you?" },
            { who: "Ravi", says: "Saturday, around eleven." },
            { who: "Caller from your office", says: "Saturday at eleven. I will send the location on this number. Thank you, Ravi." },
          ],
        },
      ],
    },
    {
      id: "our-agent",
      heading: "What our agent does with a new enquiry",
      blocks: [
        {
          kind: "p",
          text: "A lead source connects your form, ad or portal to your account. When an enquiry arrives it is saved first. Then the agent checks that it may call: your form's permission question if you have one, your do-not-call list, and the hour. If all is well it rings, and it already has the details from the form.",
        },
        {
          kind: "table",
          caption: "The same enquiry at three different hours, for a business open 10 am to 7 pm",
          head: ["It arrives", "What happens"],
          rows: [
            ["3:10 pm on a working day", "The agent calls straight away, or after a wait you choose, up to an hour"],
            ["11 pm", "It is saved and nobody is rung. With the starting setting the call is booked for 10 am, when you next open."],
            ["A day you marked as a holiday", "It waits for your next calling day"],
          ],
        },
        {
          kind: "p",
          text: "For the 11 pm enquiry you have four choices: call when you open, call three hours after you open, call the next day, or hold it until you release it yourself. No choice lets the agent ring at night. Calls go out between 9 am and 9 pm only, and your own hours can make that shorter, never longer.",
        },
        {
          kind: "note",
          title: "An old enquiry is not treated as a new one",
          text: "If your form says the person wrote more than 30 minutes before the enquiry reached us, the agent saves it and does not ring. This stops a delayed batch of old leads from being called as if they had just asked. Ring those yourself, or call them as a campaign.",
        },
        {
          kind: "p",
          text: "If nobody answers a new enquiry, you can have the agent try again up to three times after that first call. Your lead sources screen then shows the usual wait between an enquiry and the first call, and how many were rung within a minute, so you can judge us by your own figures.",
        },
      ],
    },
    {
      id: "person-better",
      heading: "When a person should make the first call",
      blocks: [
        {
          kind: "list",
          items: [
            "You get a few enquiries a week and each is worth a lot. Ring them yourself.",
            "The person described a complaint, an illness or a loss in the form.",
            "They asked for somebody by name.",
          ],
        },
        {
          kind: "p",
          text: "Many owners use both: the agent makes the first call and finds out who is serious, and a person rings those people the same day. [How the lead call runs](/jobs/lead-call) shows that handover, and [the list of integrations](/integrations) shows where enquiries can come from.",
        },
        {
          kind: "p",
          text: "On cost, an unanswered try is free. An answered call is charged for its length in 30-second steps. On {{voice}} that is {{price}}.",
        },
      ],
    },
  ],
  sources: [
    { label: "InsideSales.com and James Oldroyd, Lead Response Management Study, October 2007 (copy of the original write-up)", href: "https://www.mortech.com/hs-fs/hub/25649/file-13535879-pdf/docs/mit_study.pdf", read: "2026-12-23" },
    { label: "Harvard Business Review, The Short Life of Online Sales Leads, March 2011 (free opening only)", href: "https://hbr.org/2011/03/the-short-life-of-online-sales-leads", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/jobs/lead-call", "/trust", "/guides/choosing-a-telugu-ai-voice-agent"],
  closing: "Let your next enquiry be the test",
};
