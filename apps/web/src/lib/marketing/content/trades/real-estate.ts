import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "real-estate",
  vertical: "real_estate",
  name: "Real estate",
  title: "AI telecaller for real estate: calling portal leads",
  description:
    "How an AI telecaller rings a 99acres, MagicBricks or ad lead, sorts buyers from browsers, books the site visit, and answers when asked for the RERA number.",
  heading: "An AI telecaller for real estate enquiries",
  answer:
    "An AI telecaller for real estate rings each person who enquired about your project, asks their budget, area and when they plan to buy, and offers a site visit. Serious buyers go to your salesperson with those answers written down. It calls people who asked about property from you. It does not ring bought lists of strangers, and it never agrees a final price.",
  sections: [
    {
      id: "the-lead",
      heading: "The portal lead goes cold while your salesperson is driving",
      blocks: [
        {
          kind: "p",
          text: "A buyer who taps enquire on a listing often taps it on several others in the same sitting. Your salesperson is at a site, or on the road between two. By evening the buyer has spoken to somebody else, or no longer remembers which flat was yours. The first call is a short, repeated job: the same five questions, forty times. That is the part to hand over.",
        },
        {
          kind: "table",
          caption: "Where property enquiries come from, and how each reaches the agent",
          head: ["Source", "How it connects", "Good to know"],
          rows: [
            ["99acres, MagicBricks, Housing.com", "You ask your account manager at the portal to send leads to an address we give you", "It is their switch to turn on, so ask early"],
            ["Facebook and Instagram lead forms", "You connect the page", "Add a question where the person agrees to a call, or the lead is saved and not dialled"],
            ["Your own website form", "It posts to your private address", "Say on the form that you will call"],
            ["A board or newspaper number", "People ring and the agent answers", "Give each project its own line and you can see which one brings calls"],
          ],
        },
        {
          kind: "p",
          text: "Timing is strict. The agent rings from 9 am to 9 pm only, so a lead from 11 at night is called the next morning. A portal enquiry already more than seven days old is saved to your list and not dialled. More on this is in [calling every new lead](/jobs/lead-call).",
        },
      ],
    },
    {
      id: "sample-call",
      heading: "A buyer who wants the price before anything else",
      blocks: [
        {
          kind: "script",
          caption: "An example call the agent places to a portal enquiry, written out in English.",
          lines: [
            { who: "Agent", says: "Hello Praveen garu, this is Lakshmi from Skyline Properties. You asked about our flats in Kompally this morning. Can you talk now?" },
            { who: "Buyer", says: "Tell me the price first." },
            { who: "Agent", says: "Two bedroom flats start at 62 lakh. The final figure depends on the floor and is given at the office. Is that within what you planned?" },
            { who: "Buyer", says: "A little high. I was thinking 55." },
            { who: "Agent", says: "Understood, 55. Is this to live in, and when would you like to move?" },
            { who: "Buyer", says: "To live in. After my daughter's exams, so around May." },
            { who: "Agent", says: "Would another area nearby suit you too, or only Kompally?" },
            { who: "Buyer", says: "Medchal side is fine. Is your project RERA registered?" },
            { who: "Agent", says: "Yes. I can read you the registration number so you can check it on the Telangana RERA site." },
            { who: "Buyer", says: "Send it, don't read it." },
            { who: "Agent", says: "Shall I send it on WhatsApp to this number?" },
            { who: "Buyer", says: "Yes." },
            { who: "Agent", says: "Sent. Our Medchal flats are closer to 55. Would Sunday at 11 suit you to see one?" },
            { who: "Buyer", says: "Sunday is fine. Call me if anything changes." },
          ],
        },
        {
          kind: "p",
          text: "Three things made that call work. The starting price was in the facts, so the buyer got an answer and not a dodge. The agent took 55 lakh as useful news rather than as a no. And it had a second project to offer because somebody had written that project down. An agent with only a brochure to go on would have lost him at the second line.",
        },
      ],
    },
    {
      id: "sorting",
      heading: "Decide what serious means before the first call",
      blocks: [
        {
          kind: "p",
          text: "Most enquiries are not buyers this month, and that is no reason to throw them away. Settle the sorting with your sales team in ten minutes, in words like these.",
        },
        {
          kind: "table",
          caption: "One way a small property office could sort its answers",
          head: ["What the person said", "What happens next"],
          rows: [
            ["Budget fits, buying within three months", "Assigned to a salesperson, and your team is alerted"],
            ["Agreed to a site visit", "Goes in the diary, and a reminder can follow"],
            ["Budget fits, buying next year", "Stays on the list as interested, with the month noted"],
            ["Wanted to rent, or a wrong number", "Marked not interested and left alone"],
            ["Asked not to be called", "Added to your do-not-call list during the call"],
          ],
        },
        {
          kind: "p",
          text: "If one person shows all your sites, connect that person's Google Calendar and the agent books only when they are free. With several salespeople showing sites at the same hour, one shared calendar would turn away the second buyer. In that case let the agent note the time and let your office assign it.",
        },
      ],
    },
    {
      id: "rera",
      heading: "Give the agent your RERA number, and keep booking money off the phone",
      blocks: [
        {
          kind: "p",
          text: "Under the Real Estate (Regulation and Development) Act, 2016, a promoter may not advertise or sell in a project that needs registration until it is registered. Advertisements must show the project's registration number and the Authority's website. A registered agent may not help sell in a project that should be registered and is not. Telangana's Authority says that every real estate agent has to register.",
        },
        {
          kind: "list",
          items: [
            "Write the registration number of each project in the agent's facts, exactly as the certificate has it. If it is not there, the agent says it does not know.",
            "Take a project out of the facts until its registration comes through.",
            "Do not use a payment link for a flat booking. The Act stops a promoter taking more than ten per cent of the cost before a written agreement, and that conversation belongs at your office.",
          ],
        },
        {
          kind: "p",
          text: "We cannot tell you whether a phone call counts as an advertisement under the Act. Ask your lawyer. Having the number ready to say costs nothing either way.",
        },
      ],
    },
    {
      id: "not-for",
      heading: "What still needs your salesperson",
      blocks: [
        {
          kind: "p",
          text: "Bargaining, loan eligibility, title papers, a joint family decision and an NRI buying for parents all need a person who can judge. The agent's job ends when it has a name, a budget, a month and a time to meet. It is also the wrong tool for a purchased database: before outbound calling opens, you accept a pledge to call only people who enquired with you or already deal with you.",
        },
      ],
    },
  ],
  sources: [
    {
      label: "Real Estate (Regulation and Development) Act, 2016, sections 3, 10, 11 and 13, on the Haryana RERA site",
      href: "https://haryanarera.gov.in/admincontrol/acts",
      read: "2026-12-23",
    },
    {
      label: "Telangana Real Estate Regulatory Authority, home page: registration of agents",
      href: "https://rera.telangana.gov.in/",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/jobs/lead-call", "/jobs/campaigns", "/industries/home-services"],
  closing: "Have the first five questions asked before your salesperson calls",
};
