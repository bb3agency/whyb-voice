import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "is-ai-calling-legal-in-india",
  title: "Is AI calling legal in India? TRAI's rules in plain words",
  description:
    "TRAI does not ban AI calls, but it regulates them: declare automated calls first, ring people who agreed, and know what complaints can cost you.",
  heading: "Is AI calling legal in India?",
  answer:
    "TRAI's rules do not ban calls made by an AI agent. They regulate them. Since the September 2026 changes, a business must tell its phone company in advance that software places its calls, and an undeclared call is treated as spam. Whom you ring, what you say and how you are registered matter just as much.",
  sections: [
    {
      id: "declare",
      heading: "An automated call must be declared first",
      blocks: [
        {
          kind: "p",
          text: "TRAI is India's telecom regulator. Its rules on business calls are the Telecom Commercial Communications Customer Preference Regulations, 2018, changed several times since. The [change dated 18 September 2026](https://www.trai.gov.in/sites/default/files/2026-09/Regulation_18092026.pdf) names a new kind of call: one started by software, with no person dialling. It covers auto-diallers, robocalls and recorded or artificial voices. We read that as covering an AI phone agent that rings people.",
        },
        {
          kind: "p",
          text: "Every business that uses such calls must tell the phone company that carries them, before the calls start, and say which numbers they will come from. This part of the rules was set to begin 60 days after publication in the Gazette. We have not confirmed the Gazette date, so treat it as in force and ask your phone company how it takes the declaration.",
        },
        {
          kind: "p",
          text: "The rule is about calls you make. When a customer rings you and an agent picks up, you have not started that call.",
        },
      ],
    },
    {
      id: "cold-calling",
      heading: "Is cold calling illegal?",
      blocks: [
        {
          kind: "p",
          text: "There is no single line in these rules that says so. A call to sell something is a promotional call, and it has conditions. It may go only to people who have not blocked that type of offer, or who gave a consent that is on the official consent register. The business has to be registered with a phone company, and the number has to be from the series kept for promotions. A sales call from an ordinary mobile by an unregistered business meets none of that.",
        },
        {
          kind: "table",
          caption: "The three kinds of business call in TRAI's rules",
          head: ["Kind", "What it is", "Consent"],
          rows: [
            ["Promotional", "Any offer or advertisement. One sales line added to another call makes the whole call promotional.", "The person has not blocked that category, or gave a registered consent"],
            ["Service", "News for your own customer about something they bought: delivery, warranty, safety, a balance", "No explicit consent needed"],
            ["Service, during a purchase", "Helping a person finish a purchase in progress", "Explicit consent, good for seven days unless they renew it"],
            ["Transactional", "A reply within 30 minutes to something the customer did, such as a payment", "No explicit consent needed"],
          ],
        },
        {
          kind: "p",
          text: "Even for the last three, a business that has not registered with any phone company is still treated as sending spam. Our guide to [DLT registration](/guides/dlt-registration-for-calling) covers that part, and [the number series](/guides/140-and-1600-number-series) has its own page.",
        },
      ],
    },
    {
      id: "own-customers",
      heading: "Calling customers and people who enquired",
      blocks: [
        {
          kind: "p",
          text: "The September 2026 text says how long an enquiry counts as a relationship with you:",
        },
        {
          kind: "list",
          items: [
            "Somebody asked about your product: seven days. The enquiry must be in writing or digital, and you must keep proof of it. A spoken question in your shop does not count here.",
            "Somebody sent an application: three months.",
            "Either side ended it: it is over at once.",
          ],
        },
        {
          kind: "p",
          text: "So ring a web enquiry the same day, not next month. Keep the form with its date. If the person says stop, stop. The privacy law is separate: TRAI's text says plainly that following its rules does not free you from the Digital Personal Data Protection Act.",
        },
      ],
    },
    {
      id: "complaints",
      heading: "What a complaint can lead to",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "The person complains", body: "They have seven days from the call. They can ring or text 1909 or use TRAI's DND app." },
            { title: "The phone company counts", body: "Under the September 2026 text, five people complaining in ten days is enough. Three is enough if the phone company's own system has also flagged one of your numbers." },
            { title: "Your numbers are paused", body: "The numbers used stop making calls, and you get five working days to give your side." },
            { title: "First finding against you", body: "Every phone line you hold, with every operator, is barred from calling out for 15 days." },
            { title: "Any later finding", body: "Your lines are disconnected for a year and you are blacklisted. You may keep one number that can only receive calls." },
          ],
        },
        {
          kind: "p",
          text: "You can object to the phone company, and then to TRAI. You may have read about fines of two to ten lakh rupees. In the 2025 text those fall on phone companies that fail to act. What a caller loses is the phone lines, which for many shops is worse.",
        },
      ],
    },
    {
      id: "what-we-do",
      heading: "What WHYB Voice does, and what stays with you",
      blocks: [
        {
          kind: "p",
          text: "Our agents ring only your customers, people who enquired and people who asked for a call. You accept a no-cold-calls pledge and pass an identity check before the first outgoing call, and a bought list is refused. The owner also confirms which numbers the agents call from and lets us declare them. Ask us how far that declaration has got before you plan a campaign.",
        },
        {
          kind: "p",
          text: "Calls go out between 9 am and 9 pm, never outside. You can set shorter hours. TRAI also divides the day into slots that people can open or close for promotional calls, and some early and late ones start closed. Check them in [the 2018 regulations](https://www.trai.gov.in/sites/default/files/2024-09/RegulationUcc19072018.pdf), Schedule II, before you time an offer.",
        },
        {
          kind: "script",
          caption: "Example of an agent being asked what it is",
          lines: [
            { who: "Agent", says: "Good morning, this is the assistant from Meera Dental. You asked on our website about braces. Is now a good time?" },
            { who: "Customer", says: "Wait, am I talking to a computer?" },
            { who: "Agent", says: "Yes, I am an AI assistant calling for the clinic. I can book a visit, or ask someone from the clinic to ring you." },
            { who: "Customer", says: "Fine. But please do not call me again after this." },
            { who: "Agent", says: "Understood. I am putting you on the do-not-call list now." },
          ],
        },
        {
          kind: "note",
          title: "No tool can make you compliant",
          text: "You are the caller in the eyes of these rules, and the duties stay with your business. Our [acceptable use policy](/legal/acceptable-use) says what we check and what we refuse. For your own case, ask a lawyer who knows telecom rules.",
        },
      ],
    },
  ],
  sources: [
    { label: "TRAI, Telecom Commercial Communications Customer Preference (Third Amendment) Regulations, 2026, dated 18 September 2026", href: "https://www.trai.gov.in/sites/default/files/2026-09/Regulation_18092026.pdf", read: "2026-12-23" },
    { label: "TRAI, Second Amendment to the same regulations, dated 12 February 2025", href: "https://www.trai.gov.in/sites/default/files/2025-02/Regulation_12022025.pdf", read: "2026-12-23" },
    { label: "TRAI, Telecom Commercial Communications Customer Preference Regulations, 2018", href: "https://www.trai.gov.in/sites/default/files/2024-09/RegulationUcc19072018.pdf", read: "2026-12-23" },
    { label: "TRAI, questions and answers on unsolicited commercial communications", href: "https://trai.gov.in/faqcategory/unsolicited-commercial-communicationsucc", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/guides/dlt-registration-for-calling", "/guides/how-to-check-dnd-numbers", "/guides/is-call-recording-legal-in-india", "/jobs/campaigns"],
  closing: "Start with the people who already asked you to call",
  legal: true,
};
