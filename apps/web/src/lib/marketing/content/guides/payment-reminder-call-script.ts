import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "payment-reminder-call-script",
  title: "Payment reminder call script: polite examples",
  description:
    "Polite call scripts for your own unpaid fees and invoices: before the due date, just after it and when money is short. Plus the RBI rules lenders must follow.",
  heading: "Payment reminder call scripts",
  answer:
    "Say who you are, name the bill, the amount and the date, then ask when they expect to pay. Be polite, never threaten, and never take card details or an OTP by phone. These scripts are for your own fees and invoices, not for recovering loans.",
  sections: [
    {
      id: "scripts",
      heading: "Three scripts to copy",
      blocks: [
        { kind: "p", text: "These are written examples. Speak only to the person who owes the money. If somebody else answers, say your name, ask for a good time to call and say nothing about a bill." },
        {
          kind: "script",
          caption: "Example 1: two days before a coaching fee is due",
          lines: [
            { who: "Institute", says: "Good morning, is this Mr Prasad? I am calling from Vidya Coaching." },
            { who: "Mr Prasad", says: "Yes, tell me." },
            { who: "Institute", says: "Anil's second term fee is 12,000 rupees and it is due this Friday. Do you have the payment details?" },
            { who: "Mr Prasad", says: "Please send them again." },
            { who: "Institute", says: "I will send them on WhatsApp to this number. Thank you for your time." },
          ],
        },
        {
          kind: "script",
          caption: "Example 2: an invoice one week late",
          lines: [
            { who: "Supplier", says: "Hello Suresh, this is Kiran from Sri Balaji Packaging. Invoice 214 for 38,500 rupees was due last Monday. Has it been paid already?" },
            { who: "Suresh", says: "Not yet. My own payment is held up." },
            { who: "Supplier", says: "I understand. Which date can I write down?" },
            { who: "Suresh", says: "The fifth." },
            { who: "Supplier", says: "The fifth, for the full 38,500. I will call on the sixth only if it has not come. Thank you." },
          ],
        },
        {
          kind: "script",
          caption: "Example 3: the customer says the bill is wrong",
          lines: [
            { who: "Service centre", says: "Hello, this is City Auto Care about the balance of 2,400 rupees from your car service on the ninth." },
            { who: "Customer", says: "I am not paying that. The noise is still there." },
            { who: "Service centre", says: "I am sorry about that. I will not ask for the payment now. Can our service manager call you today about the noise?" },
            { who: "Customer", says: "Yes, after four." },
            { who: "Service centre", says: "He will call after four. Thank you for telling me." },
          ],
        },
      ],
    },
    {
      id: "words",
      heading: "What to say",
      blocks: [
        {
          kind: "table",
          caption: "Common moments in a payment call",
          head: ["Moment", "Say", "Do not say"],
          rows: [
            ["They say it is paid", "Thank you, I will check and tell you if I cannot find it", "Our system shows nothing"],
            ["They need time", "Which date suits you?", "This is your last chance"],
            ["They can pay a part", "How much today, and when can the rest come?", "We only accept the full amount, unless that is your rule"],
            ["They go quiet or angry", "I will send the bill and call another day", "Anything about their family, office or neighbours"],
          ],
        },
        { kind: "p", text: "One call before the date, one a few days after, and one on the day they promised is usually enough. After that, write to them or meet them." },
      ],
    },
    {
      id: "loans",
      heading: "RBI rules for loans",
      blocks: [
        {
          kind: "p",
          text: "Loan recovery has its own rules. The Reserve Bank's [circular of August 2022](https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12378) told the lenders it regulates not to call borrowers before 8 am or after 7 pm for overdue loans, and not to harass them. In August 2026 it issued fuller directions, in force from 1 January 2027.",
        },
        {
          kind: "table",
          caption: "Some of what the 2026 directions ask of commercial banks and most finance companies (NBFCs)",
          head: ["Subject", "The rule, in short"],
          rows: [
            ["Hours", "Contact only from 8 am to 7 pm, unless the borrower asked for another time"],
            ["Who is spoken to", "Only the borrower or the guarantor"],
            ["Records", "The time and number of calls are written down, and calls are recorded and kept for six months"],
            ["Manner", "No threats, no abuse, no excessive calling, no pressure through relatives, friends or co-workers"],
            ["Outside agents", "They must hold the debt recovery certificate of the Indian Institute of Banking and Finance. NBFC agents already at work are given time to get it."],
          ],
        },
        {
          kind: "note",
          title: "Do not use this for loan recovery",
          text: "Our calling day runs to 9 pm and unless you choose to keep them longer, our copies of recordings are deleted after 90 days. A lender needs a shorter day and a longer record, and must meet the rest of the directions. A regulated lender should take its own legal advice first. We do not sell a loan recovery service.",
        },
      ],
    },
    {
      id: "our-agent",
      heading: "What our agent does",
      blocks: [
        { kind: "p", text: "It can remind your own customers about your own dues. The ready-made payment reminder sends a WhatsApp at 11 am two days before the date, then calls the next day. For a list of late invoices you run a campaign, with the amount and date taken from your list." },
        {
          kind: "list",
          items: [
            "It says which business it is calling for, and asks for a date.",
            "If you connect your own Razorpay account, it can send a payment link by WhatsApp during the call.",
            "Our policy does not let you script it to ask for an OTP, a card number or a bank password.",
            "It writes down a promise to pay or a dispute. It cannot see your bank account, so \"already paid\" is for your team to check.",
            "It stops for good when somebody says not to call again.",
          ],
        },
        {
          kind: "p",
          text: "Our [acceptable use policy](/legal/acceptable-use) bans debt collection by intimidation, harassment or repeated calling. It also bans calling for some other business under your name, so a collection agency cannot use it for its clients without a written agreement. Leave discounts out of the script: a payment reminder that sells something is a sales call, and the launch check stops it.",
        },
        {
          kind: "p",
          text: "Call yourself when the sum is large or the bill is in dispute. The [reminders page](/jobs/reminders) has the settings, and [the pricing page](/pricing) has the price of a minute.",
        },
      ],
    },
  ],
  sources: [
    { label: "Reserve Bank of India, Responsibilities of regulated entities employing recovery agents, 12 August 2022", href: "https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12378", read: "2026-12-23" },
    { label: "Reserve Bank of India, Commercial Banks, Responsible Business Conduct, Fourth Amendment Directions, 6 August 2026", href: "https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13665&Mode=0", read: "2026-12-23" },
    { label: "Reserve Bank of India, Non-Banking Financial Companies, Responsible Business Conduct, Third Amendment Directions, 6 August 2026", href: "https://www.rbi.org.in/scripts/NotificationUser.aspx?Id=13672&Mode=0", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/jobs/reminders", "/guides/appointment-reminder-call-script", "/jobs/campaigns", "/trust"],
  closing: "Try it on your own phone",
  legal: true,
};
