import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "coaching-institutes",
  vertical: "education",
  name: "Coaching institutes",
  title: "AI phone agent for coaching institute admission calls",
  description:
    "Admission season on one phone line: how an agent answers parents on batches and fees, fills demo classes, and stays clear of promises about ranks.",
  heading: "Answer every admission enquiry in the weeks that decide your year",
  answer:
    "A phone agent for a coaching institute takes admission enquiries when your counsellor is already on another call. It explains batches, timings and fees from what you wrote, asks the student's class and course, and invites them to a demo. It promises no rank, seat or scholarship. A counsellor then speaks to the parents who are close to deciding.",
  sections: [
    {
      id: "season",
      heading: "Your phone has a season",
      blocks: [
        {
          kind: "p",
          text: "Results come out in the morning and by noon the line is engaged. For the next few weeks, parents ring between office work and dinner, many of them to three institutes in a row. Then the phone goes quiet until the next exam. Hiring for the peak means paying for the quiet months, and temporary staff learn your fee structure just as the rush ends.",
        },
        {
          kind: "p",
          text: "An agent takes several calls side by side, and you pay for minutes used rather than a monthly plan, so it suits this shape. In a slow month with six enquiries a week, your own counsellor is the better answer.",
        },
      ],
    },
    {
      id: "parent-or-student",
      heading: "The parent and the student ask different questions",
      blocks: [
        {
          kind: "table",
          caption: "Two callers, one admission",
          head: ["What we compare", "A parent", "A student"],
          rows: [
            ["Opens with", "Fees, and whether there is a discount", "Who teaches physics, and how hard the tests are"],
            ["Is really asking", "Is my child safe and serious here?", "Will I keep up with this batch?"],
            ["Usually rings", "Evenings and Sundays", "Afternoons, after school or college"],
            ["What moves them", "A talk with a named counsellor", "Sitting in one real class"],
          ],
        },
        {
          kind: "p",
          text: "So write two short paths in the script. Have the agent ask early who it is speaking to, and offer the parent a counsellor and the student a class. If the student is under 18, ask for a parent's number before anything is agreed.",
        },
      ],
    },
    {
      id: "sample-call",
      heading: "The father who asks for a promise",
      blocks: [
        {
          kind: "script",
          caption: "An example admission enquiry, written out in English. The agent gives the fee, refuses the promise and offers the class.",
          lines: [
            { who: "Agent", says: "Hello, Vidya Coaching Centre admissions. Are you calling for yourself or for your son or daughter?" },
            { who: "Father", says: "My son. He finished tenth. What is the fee for your two year JEE batch?" },
            { who: "Agent", says: "It is 95,000 rupees a year, and you can pay in three parts. Is he looking at the morning batch or the evening one?" },
            { who: "Father", says: "Evening. Tell me honestly, will he get into an IIT?" },
            { who: "Agent", says: "Nobody can promise that, and I won't. I can tell you how the course runs and how often he will be tested." },
            { who: "Father", says: "The other institute said they are sure." },
            { who: "Agent", says: "I can only speak for us. There are tests every second Sunday, and parents get the marks. Would he like to sit in one evening class before you decide?" },
            { who: "Father", says: "Is that free?" },
            { who: "Agent", says: "Yes, the demo class is free. Thursday at 6 in Dilsukhnagar?" },
            { who: "Father", says: "Thursday is all right. And I want to talk to somebody about the fee." },
            { who: "Agent", says: "I'll ask our counsellor to call you. Is tomorrow after 5 convenient?" },
            { who: "Father", says: "After 6." },
            { who: "Agent", says: "After 6 tomorrow, then. May I have your son's name for the class?" },
          ],
        },
      ],
    },
    {
      id: "promises",
      heading: "The rule on promises covers your advertising. Hold the phone to it too",
      blocks: [
        {
          kind: "p",
          text: "The Central Consumer Protection Authority issued guidelines on misleading advertisements by coaching centres in November 2024. They treat it as misleading to make false claims about fees, refunds, faculty, ranks or number of selections, to claim that enrolling ensures a rank or a seat, or to create false urgency about places.",
        },
        {
          kind: "p",
          text: "The guidelines are written for advertisements. We do not claim they settle what may be said on a phone call. A sentence you could not print is still a bad sentence to say to a father, so take these out of any script:",
        },
        {
          kind: "list",
          items: [
            "\"Only two seats left\", unless it is true at that hour. A phone agent will go on saying it for weeks after it stopped being true.",
            "A topper's name or marks. The guidelines ask for the student's written consent, given after the result, before you use them in an advertisement.",
            "Any success rate you cannot show the working for.",
            "A refund line shorter than your real refund policy.",
          ],
        },
      ],
    },
    {
      id: "demo-classes",
      heading: "Do not put a demo class in the booking calendar",
      blocks: [
        {
          kind: "p",
          text: "This catches people out. When our agent books in Google Calendar, a time is either free or taken. That is perfect for a counsellor, who meets one family at a time. It is wrong for a class of forty, because the first student to book would close it for the other thirty-nine.",
        },
        {
          kind: "steps",
          items: [
            { title: "Counsellor meetings go in the calendar", body: "Connect the counsellor's own calendar, with the hours they meet families." },
            { title: "Demo names go in a sheet", body: "The agent notes the class and day, and each call adds a row to your Google Sheet. Count the rows for each day." },
            { title: "Close a full class by hand", body: "When Thursday is full, change the facts to offer Saturday. The agent says what the facts say." },
            { title: "Ring those who did not come", body: "Upload them as a [calling list](/jobs/campaigns) with a short script that asks what happened and offers another day." },
          ],
        },
      ],
    },
    {
      id: "counsellor",
      heading: "Leave these to your counsellor",
      blocks: [
        {
          kind: "p",
          text: "Fee concessions, a student who failed and is low, a parent and child who disagree, hostel worries, and any complaint about a teacher. Tell the agent to offer a call back for each of these and to give the reason in the note, so your counsellor does not have to start from the beginning.",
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
  updated: "2026-12-23",
  related: ["/jobs/campaigns", "/jobs/lead-call", "/telugu"],
  closing: "Set it up before the results come out, not after",
};
