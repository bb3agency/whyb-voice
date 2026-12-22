import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "how-to-check-dnd-numbers",
  title: "DND check: how to see if a number is on DND",
  description:
    "Check or change your own DND with the TRAI app or 1909. A business cannot look numbers up one by one, so here is how a list gets checked instead.",
  heading: "How to check whether a number is on DND",
  answer:
    "For your own number, open the TRAI DND app or call 1909. Both are free. For somebody else's number there is no public search. A business that wants to promote something has its whole list checked by a registered telemarketer through a phone company, and that result is good only until midnight.",
  sections: [
    {
      id: "own-number",
      heading: "Check or change DND on your own phone",
      blocks: [
        {
          kind: "p",
          text: "DND means do not disturb. The proper name is the customer preference register. TRAI's [DND app](https://www.trai.gov.in/portals-apps/trai-apps) shows your current status and lets you change it. You can also ring 1909, use your phone company's own app or website, or send a text to 1909:",
        },
        {
          kind: "table",
          caption: "What to text to 1909, from the September 2026 list",
          head: ["To block offers about", "Text", "To allow them again"],
          rows: [
            ["Everything promotional", "BLOCK PROMO", "UNBLOCK ALL"],
            ["Banking, insurance, credit cards", "BLOCK 1", "UNBLOCK 91"],
            ["Real estate", "BLOCK 2", "UNBLOCK 92"],
            ["Education", "BLOCK 3", "UNBLOCK 93"],
            ["Health", "BLOCK 4", "UNBLOCK 94"],
            ["Consumer goods and vehicles", "BLOCK 5", "UNBLOCK 95"],
            ["Phone, media, entertainment and IT", "BLOCK 6", "UNBLOCK 96"],
            ["Travel and leisure", "BLOCK 7", "UNBLOCK 97"],
            ["Food and drink", "BLOCK 8", "UNBLOCK 98"],
          ],
        },
        {
          kind: "p",
          text: "Your phone company should confirm within 15 minutes with a reference number, and the choice should work within 24 hours. An older TRAI answer page says to allow seven days before you complain. If an unwanted sales call comes after that, report it on 1909 or in the app within seven days of the call.",
        },
      ],
    },
    {
      id: "still-ring",
      heading: "What DND does not block",
      blocks: [
        {
          kind: "p",
          text: "People are often surprised that calls still come. DND stops offers. It does not stop these:",
        },
        {
          kind: "list",
          items: [
            "A courier, a bank alert or a garage telling you about something you already bought. These are service or transaction calls.",
            "Calls and texts sent on the government's orders.",
            "A firm you gave a clear, registered consent to. On the official consent register, that yes counts above your block.",
            "Fraudsters, who do not check any list. Report those on [Sanchar Saathi](https://www.sancharsaathi.gov.in).",
          ],
        },
        {
          kind: "p",
          text: "An old \"block everything\" setting used to cover service calls as well. The September 2026 change turns it into a block on promotion only.",
        },
      ],
    },
    {
      id: "business",
      heading: "Can a business look a number up?",
      blocks: [
        {
          kind: "p",
          text: "Not one by one, and not by downloading the register. BSNL's [help page](https://www.ucc-bsnl.co.in/faq/) says telemarketers have no access to the preference and consent records. What exists is a list check, which the trade calls scrubbing:",
        },
        {
          kind: "steps",
          items: [
            { title: "A registered telemarketer uploads the list", body: "Your business must be registered too. An owner with a spreadsheet cannot do it alone." },
            { title: "The phone company's system compares it", body: "It looks at each number's blocks and consents for your type of offer." },
            { title: "A count comes back", body: "BSNL says the report gives how many passed. It does not name the numbers that failed." },
            { title: "It expires at midnight", body: "The checked file is good until 23:59:59. Tomorrow's calls need a new check." },
          ],
        },
        {
          kind: "p",
          text: "Be careful with websites that offer a free DND check for any number. We found nothing in TRAI's rules that gives them the register, and you may be handing them your customers' numbers.",
        },
        {
          kind: "p",
          text: "How common is it? TRAI counted about 22.4 crore registered preferences on 30 September 2026, for 134.9 crore connections. So roughly one number in six on a cold list may have a block on it.",
        },
      ],
    },
    {
      id: "small-shop",
      heading: "The list a small business does control",
      blocks: [
        {
          kind: "p",
          text: "If you ring only your customers and people who asked, the national check for promotions may never come up. Your own list matters every day. Keep one place where you write down everyone who said \"do not call me\", and make all staff look at it first. A relationship ends when the person ends it, whatever the national register says.",
        },
        {
          kind: "p",
          text: "And watch what you say. If a service reminder ends with \"we also have 20 percent off\", the whole call becomes promotional, and then the person's DND choice applies to it.",
        },
      ],
    },
    {
      id: "our-checks",
      heading: "What our agent checks before each call",
      blocks: [
        {
          kind: "table",
          caption: "Checks WHYB Voice makes just before it dials, each time",
          head: ["What it finds", "What happens"],
          rows: [
            ["The number is on your do-not-call list, or blocked for everyone on our platform", "No call"],
            ["The person took back their permission, or it has run out", "No call"],
            ["It is before 9 am, after 9 pm, or outside your own hours", "The call waits"],
            ["This person has already had as many calls today as the daily limit allows", "No more today"],
            ["It is not an Indian number", "No call"],
            ["A promotional campaign has no national list check on record for today", "The campaign does not run"],
          ],
        },
        {
          kind: "p",
          text: "When someone says \"stop calling me\" during a call, the agent adds the number to your list on the spot, so a second campaign cannot ring them an hour later. The list is live: a number added at noon is respected at one minute past.",
        },
        {
          kind: "p",
          text: "Two limits to know. We do not check service calls against the national register, because its blocks do not cover them, so labelling a call correctly is your job. And we cannot run the national check for you today, since we are not a registered telemarketer. In practice our agents are for [reminders](/jobs/reminders), call-backs and enquiries, not mass promotion.",
        },
      ],
    },
  ],
  sources: [
    { label: "TRAI, Third Amendment to the commercial communications regulations, Schedule II changes, 18 September 2026", href: "https://www.trai.gov.in/sites/default/files/2026-09/Regulation_18092026.pdf", read: "2026-12-23" },
    { label: "TRAI, the 2018 regulations, regulations 6 and 7 on recording a preference", href: "https://www.trai.gov.in/sites/default/files/2024-09/RegulationUcc19072018.pdf", read: "2026-12-23" },
    { label: "TRAI, Second Amendment, meaning of promotional calls and consent, 12 February 2025", href: "https://www.trai.gov.in/sites/default/files/2025-02/Regulation_12022025.pdf", read: "2026-12-23" },
    { label: "TRAI, press release 158 of 2026, registered preferences on 30 September 2026", href: "https://www.trai.gov.in/sites/default/files/2026-11/PR_No158of2026.pdf", read: "2026-12-23" },
    { label: "TRAI, page of its apps, with the DND app", href: "https://www.trai.gov.in/portals-apps/trai-apps", read: "2026-12-23" },
    { label: "TRAI, questions and answers on unsolicited commercial communications", href: "https://trai.gov.in/faqcategory/unsolicited-commercial-communicationsucc", read: "2026-12-23" },
    { label: "BSNL, DLT questions and answers", href: "https://www.ucc-bsnl.co.in/faq/", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/guides/is-ai-calling-legal-in-india", "/guides/dlt-registration-for-calling", "/jobs/reminders", "/jobs/campaigns"],
  closing: "Ring the people who want to hear from you",
  legal: true,
};
