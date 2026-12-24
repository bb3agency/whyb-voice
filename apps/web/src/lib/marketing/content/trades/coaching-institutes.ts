import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "coaching-institutes",
  vertical: "education",
  name: "Coaching institutes",
  title: "AI phone agent for coaching institute admission calls",
  description:
    "Admission season on one phone line: how an agent answers parents on batches and fees, fills demo classes, and stays clear of promises about ranks.",
  heading: "AI phone agent for coaching institutes",
  answer: "It answers admission calls about batches and fees, and invites students to a demo class.",
  sections: [
    {
      id: "season",
      heading: "Calls it handles",
      blocks: [
        {
          kind: "p",
          text: "The agent takes several calls at the same time, and you pay for the minutes used.",
        },
        {
          kind: "table",
          caption: "Parents and students ask for different things",
          head: ["Who calls", "Asks about", "Usually calls", "Offer them"],
          rows: [
            ["A parent", "Fees and discounts", "Evenings and Sundays", "A talk with a named counsellor"],
            ["A student", "Teachers, and how hard the tests are", "Afternoons, after school or college", "One real class"],
          ],
        },
        {
          kind: "p",
          text: "Have the agent ask early who it is speaking to. If the student is under 18, ask for a parent's number before anything is agreed.",
        },
      ],
    },
    {
      id: "sample-call",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "An example admission enquiry, written out in English. The agent gives the fee and refuses to promise a seat.",
          lines: [
            { who: "Agent", says: "Hello, Vidya Coaching Centre admissions. Are you calling for yourself or for your son or daughter?" },
            { who: "Father", says: "My son. He finished tenth. What is the fee for your two year JEE batch?" },
            { who: "Agent", says: "It is 95,000 rupees a year, and you can pay in three parts. Is he looking at the morning batch or the evening one?" },
            { who: "Father", says: "Evening. Tell me, will he get into an IIT?" },
            { who: "Agent", says: "Nobody can promise that, and I won't. There are tests every second Sunday, and parents get the marks. Would he like to sit in a free demo class on Thursday at 6?" },
            { who: "Father", says: "Thursday is all right. And I want to talk to somebody about the fee." },
            { who: "Agent", says: "I'll ask our counsellor to call you tomorrow after 5. May I have your son's name for the class?" },
          ],
        },
      ],
    },
    {
      id: "promises",
      heading: "What it never says",
      blocks: [
        {
          kind: "p",
          text: "The Central Consumer Protection Authority issued guidelines on misleading advertisements by coaching centres in November 2024. They treat it as misleading to make false claims about fees, refunds, faculty, ranks or number of selections, to claim that enrolling ensures a rank or a seat, or to create false urgency about places.",
        },
        {
          kind: "p",
          text: "The guidelines are written for advertisements, and we do not claim they settle what may be said on a phone call. Keep these out of the script too:",
        },
        {
          kind: "list",
          items: [
            "\"Only two seats left\", unless it is true at that hour.",
            "A topper's name or marks. The guidelines ask for the student's written consent, given after the result, before you use them in an advertisement.",
            "Any success rate you cannot show the working for.",
            "A refund line shorter than your real refund policy.",
          ],
        },
      ],
    },
    {
      id: "demo-classes",
      heading: "Bookings",
      blocks: [
        {
          kind: "p",
          text: "The agent reads each time in Google Calendar as free or taken. In a class of forty, the first booking would close it for the other thirty-nine. So keep meetings and classes apart:",
        },
        {
          kind: "list",
          items: [
            "Counsellor meetings: connect the counsellor's own calendar, with the hours they meet families.",
            "Demo classes: the agent notes the class and day, and each call adds a row to your Google Sheet.",
            "A full class: change the facts to offer another day. The agent says what the facts say.",
          ],
        },
      ],
    },
    {
      id: "counsellor",
      heading: "Calls for your staff",
      blocks: [
        {
          kind: "p",
          text: "Fee concessions, a student who failed, a parent and child who disagree, hostel worries, and complaints about a teacher. Tell the agent to offer a call back for each.",
        },
        {
          kind: "p",
          text: "If you get six enquiries a week, your own counsellor is the better choice.",
        },
      ],
    },
  ],
  sources: [
    {
      label: "Central Consumer Protection Authority, Guidelines for Prevention of Misleading Advertisement in Coaching Sector, 2024 (copy of the text as issued, hosted by LiveLaw)",
      href: "https://livelaw.in/pdf_upload/guidelines-for-prevention-of-misleading-advertisement-in-coaching-sector-2024-571711.pdf",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/jobs/campaigns", "/jobs/lead-call", "/telugu"],
  closing: "Try it for your institute",
};
