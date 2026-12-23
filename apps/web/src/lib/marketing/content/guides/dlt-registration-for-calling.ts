import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "dlt-registration-for-calling",
  title: "DLT registration for calling: who, how and what it costs",
  description:
    "DLT is the shared record phone companies keep of businesses that call and text. What TRAI asks of a small business, the steps, the fee and the papers.",
  heading: "DLT registration for business calls",
  answer:
    "DLT is a shared record, kept by India's phone companies, of every business that makes commercial calls or sends commercial texts. TRAI's guidance asks all such businesses, small ones included, to register with one phone company first. The one fee for calling businesses we could confirm is ₹5,000 plus GST, so it is not free everywhere.",
  sections: [
    {
      id: "what",
      heading: "What DLT is, in one minute",
      blocks: [
        {
          kind: "p",
          text: "The letters stand for distributed ledger technology. Forget the name. Think of a register that every operator can read. It holds who you are, which sender names and numbers you use, which text messages you have had approved, and which people have agreed to hear from you or blocked you.",
        },
        {
          kind: "p",
          text: "Two words come up on every form. A principal entity is the business whose goods or services the call is about. That is you. A telemarketer is a firm registered to deliver calls or texts for others.",
        },
      ],
    },
    {
      id: "mandatory",
      heading: "Is it mandatory for calls, or only for SMS?",
      blocks: [
        {
          kind: "p",
          text: "Many owners meet DLT through bulk SMS and think it stops there. It does not. TRAI's [guidelines for senders of June 2024](https://connectbroadband.in/cms/TRAI%20Guidelines%20for%20PEs%20-%2018%20June%202024.pdf) speak of voice calls and messages together, and list \"big and small businesses\" among those who must register before sending either.",
        },
        {
          kind: "p",
          text: "The regulation itself was tightened in [February 2025](https://www.trai.gov.in/sites/default/files/2025-02/Regulation_12022025.pdf). A business that is not registered with any phone company may not make commercial calls. If it does, the calls count as spam even when they are polite and useful, and its lines can be suspended or cut.",
        },
        {
          kind: "table",
          caption: "What registration involves for texts and for calls",
          head: ["What we compare", "Texts", "Calls"],
          rows: [
            ["Register the business", "Yes", "Yes"],
            ["Register a sender name or number", "A short sender name", "Numbers from the 140 or 160 family"],
            ["Get the wording approved", "Yes, each message template", "The guidelines ask for templates for messages only"],
            ["Tell the phone company that software dials", "Does not apply", "Yes, under the September 2026 change"],
          ],
        },
        {
          kind: "note",
          title: "Where it is unclear for a small firm",
          text: "A commercial communication is a call or text whose main purpose is to inform people about goods or services, advertise them or ask for business. A sales call plainly fits. Is ringing one patient about her own appointment covered? The definition of a service call suggests yes. We have not found a TRAI text that carves out small firms, though the 2026 change lets TRAI set different terms for different classes of sender. Ask your phone company, and get the answer in writing.",
        },
      ],
    },
    {
      id: "steps",
      heading: "How to register",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Choose one phone company's DLT site", body: "Vodafone Idea's help page says a business registers once, with any one operator, and the ID it gets works with all of them." },
            { title: "Sign up as an enterprise or principal entity", body: "Do not pick telemarketer. That is for firms that deliver calls and texts for other people, and it costs more." },
            { title: "Upload your papers", body: "Tata Tele asks for the business PAN and an address proof such as the GST certificate, with the mobile number and email of the person in charge. A sole owner can register." },
            { title: "Pay and wait", body: "Vodafone Idea says 72 hours after payment. Tata Tele says three to seven working days." },
            { title: "Add your numbers", body: "Apply for the number series that fits your calls, then declare any that software will dial from." },
          ],
        },
        {
          kind: "p",
          text: "The February 2025 change also asks phone companies to check a business in person and to verify the authorised person by fingerprint or similar. So expect more than a form.",
        },
      ],
    },
    {
      id: "cost",
      heading: "Is DLT registration free?",
      blocks: [
        {
          kind: "table",
          caption: "What two operators publish on their own help pages, read on 23 December 2026",
          head: ["Item", "Tata Tele", "Vodafone Idea"],
          rows: [
            ["Fee for a principal entity", "₹5,000 plus GST", "Says a fee is due, does not state it on that page"],
            ["How long it lasts", "5 years", "1 year, with 30 days' grace"],
            ["Fee for a telemarketer", "₹5,000 plus GST, and a ₹50,000 refundable deposit if it delivers calls or texts", "₹5,000, and ₹50,000 more if it delivers calls or texts"],
          ],
        },
        {
          kind: "p",
          text: "You will see other figures on sellers' blogs, including \"free\". We could not check those against an operator's own page, so we leave them out. Look at the fee and the renewal period together: a yearly fee and a five-year fee are not the same price.",
        },
      ],
    },
    {
      id: "with-us",
      heading: "What WHYB Voice asks of you",
      blocks: [
        {
          kind: "p",
          text: "Here is what our product does. It is not a view on what the law asks of you.",
        },
        {
          kind: "list",
          items: [
            "To answer incoming calls, you need no DLT papers with us.",
            "To make outgoing calls, we check your business's identity, and the owner accepts a no-cold-calls pledge and confirms the numbers your agents call from. We do not ask for a DLT ID.",
            "We are not a registered telemarketer, and we do not register you with a phone company.",
            "A promotional campaign stays on hold until a same-day check of its list against the national preference register is on record. That check runs through a registered telemarketer, so today you should not plan on using our agents for promotion.",
          ],
        },
        {
          kind: "p",
          text: "Why build it this way? Our agents are for people who already know the business: the caller who rang and got no answer, the parent who filled in a form, the customer with a booking. If mass selling by phone is your plan, register, get 140 numbers and use a registered telemarketer. We are the wrong choice for that.",
        },
        {
          kind: "p",
          text: "Passing our checks does not register you anywhere, and the caller's duties remain yours. [Our acceptable use policy](/legal/acceptable-use) sets out who answers for what. The [guide to the number series](/guides/140-and-1600-number-series) explains why small firms are in an awkward spot just now.",
        },
      ],
    },
  ],
  sources: [
    { label: "TRAI, Important Guidelines for sending commercial communication, 18 June 2024 (copy published by the operator Connect Broadband)", href: "https://connectbroadband.in/cms/TRAI%20Guidelines%20for%20PEs%20-%2018%20June%202024.pdf", read: "2026-12-23" },
    { label: "Reserve Bank of India, circular of 17 January 2025, which carries the same TRAI guidelines as an annex", href: "https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12770", read: "2026-12-23" },
    { label: "TRAI, Second Amendment to the 2018 regulations, 12 February 2025", href: "https://www.trai.gov.in/sites/default/files/2025-02/Regulation_12022025.pdf", read: "2026-12-23" },
    { label: "TRAI, Third Amendment to the 2018 regulations, 18 September 2026", href: "https://www.trai.gov.in/sites/default/files/2026-09/Regulation_18092026.pdf", read: "2026-12-23" },
    { label: "Tata Tele Business Services, DLT questions and answers", href: "https://www.tatatelebusiness.com/pdf/dlt/FAQ.pdf", read: "2026-12-23" },
    { label: "Vodafone Idea, DLT questions and answers", href: "https://www.vilpower.in/faq/", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/guides/140-and-1600-number-series", "/guides/is-ai-calling-legal-in-india", "/guides/auto-dialer-vs-ai-calling-agent", "/trust"],
  closing: "Begin with the calls that come to you",
  legal: true,
};
