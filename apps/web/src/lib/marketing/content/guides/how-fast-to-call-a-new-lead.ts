import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "how-fast-to-call-a-new-lead",
  title: "Speed to lead: how fast to call a new enquiry",
  description:
    "Call a new enquiry while the person still has the phone in hand. What the 5-minute study measured, and how a small team can do it.",
  heading: "How fast to call new leads",
  answer:
    "Call as soon as the enquiry arrives, during hours when a call is welcome. The person has just asked and still remembers why. Make one person or one phone agent responsible for the first call, and have a fixed plan for enquiries that come in at night.",
  sections: [
    {
      id: "five-minutes",
      heading: "What the 5-minute study found",
      blocks: [
        {
          kind: "p",
          text: "The advice to call within 5 minutes comes from a [study presented in October 2007](https://www.mortech.com/hs-fs/hub/25649/file-13535879-pdf/docs/mit_study.pdf) by InsideSales.com, a company selling software for calling leads, with James Oldroyd, then at MIT.",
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
          text: "It shows that waiting made people harder to reach in those six companies. It does not prove that you will sell 21 times more.",
        },
      ],
    },
    {
      id: "small-team",
      heading: "A plan for small teams",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Bring every enquiry to one place", body: "The website form, the ad form, the portal and WhatsApp should all end in one list." },
            { title: "Name who calls first, for each hour", body: "One name for the morning, one for the afternoon, one for the day off." },
            { title: "Keep the first call under two minutes", body: "Say who you are and what they asked about, ask two or three questions, and agree the next step." },
            { title: "Decide the second try now", body: "If nobody picks up, call again at a different time of day. After three tries, send a message and stop." },
          ],
        },
      ],
    },
    {
      id: "sample-call",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "Example of a first call, about a two-bedroom flat",
          lines: [
            { who: "Caller from your office", says: "Hello, is that Ravi? This is Sita from Lakshmi Homes. You asked about the two-bedroom flat in Kompally a few minutes ago. Can you talk now?" },
            { who: "Ravi", says: "Yes, tell me. What is the price?" },
            { who: "Caller from your office", says: "It starts at 62 lakhs. Is that near what you had in mind?" },
            { who: "Ravi", says: "A little high, but I would like to see it on Saturday, around eleven." },
            { who: "Caller from your office", says: "Saturday at eleven. I will send the location on this number. Thank you, Ravi." },
          ],
        },
      ],
    },
    {
      id: "our-agent",
      heading: "What our agent does",
      blocks: [
        {
          kind: "p",
          text: "A lead source connects your form, ad or portal to your account. When an enquiry arrives it is saved first. Then the agent checks that it may call: your form's permission question if you have one, your do-not-call list, and the hour.",
        },
        {
          kind: "table",
          caption: "The same enquiry at three different hours, for a business open 10 am to 7 pm",
          head: ["It arrives", "What happens"],
          rows: [
            ["3:10 pm on a working day", "The agent calls straight away, or after a wait you choose, up to an hour"],
            ["11 pm", "It is saved and nobody is called. With the starting setting the call is booked for 10 am, when you next open."],
            ["A day you marked as a holiday", "It waits for your next calling day"],
          ],
        },
        {
          kind: "p",
          text: "For the 11 pm enquiry you have four choices: call when you open, call three hours after you open, call the next day, or hold it until you release it yourself. Calls go out between 9 am and 9 pm only, and your own hours can make that shorter, never longer.",
        },
        {
          kind: "note",
          title: "Old enquiries are only saved",
          text: "If your form says the person wrote more than 30 minutes before the enquiry reached us, the agent saves it and does not call. Call those yourself, or as a campaign.",
        },
        {
          kind: "p",
          text: "If nobody answers a new enquiry, you can have the agent try again up to three times after that first call. Lead sources & hours then shows the usual wait before the first call.",
        },
      ],
    },
    {
      id: "person-better",
      heading: "When a person should call",
      blocks: [
        {
          kind: "list",
          items: [
            "You get a few enquiries a week and each is worth a lot.",
            "The person described a complaint, an illness or a loss in the form.",
            "They asked for somebody by name.",
          ],
        },
        {
          kind: "p",
          text: "See [how the lead call runs](/jobs/lead-call) and [where enquiries can come from](/integrations).",
        },
        {
          kind: "p",
          text: "An unanswered try is free. An answered call is charged for its length in 30-second steps. On {{voice}} that is {{price}}.",
        },
      ],
    },
  ],
  sources: [
    { label: "InsideSales.com and James Oldroyd, Lead Response Management Study, October 2007 (copy of the original write-up)", href: "https://www.mortech.com/hs-fs/hub/25649/file-13535879-pdf/docs/mit_study.pdf", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/jobs/lead-call", "/trust", "/guides/choosing-a-telugu-ai-voice-agent"],
  closing: "Try it on your own phone",
};
