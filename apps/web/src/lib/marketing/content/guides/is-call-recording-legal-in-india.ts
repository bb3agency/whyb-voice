import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "is-call-recording-legal-in-india",
  title: "Is call recording legal in India without consent?",
  description:
    "What the telecom law, the privacy law and the courts say about recording business calls in India, what is still undecided, and what to tell your callers.",
  heading: "Is it legal to record business calls in India?",
  answer:
    "We found no Indian law that plainly bans a business from recording its own calls, and none that plainly allows it in secret. Courts have treated secret recording as a breach of privacy, though the Supreme Court has allowed one as evidence. The new privacy law's main duties begin on 13 May 2027. The safe habit is to tell every caller.",
  sections: [
    {
      id: "four-places",
      heading: "Four places to look, and what each one says",
      blocks: [
        {
          kind: "table",
          caption: "Where the law on recording stands on 23 December 2026",
          head: ["Source", "What it covers", "What it leaves open"],
          rows: [
            ["Telecommunications Act, 2023", "Makes it an offence to intercept a message unlawfully: up to three years in prison, a fine of up to ₹2 crore, or both", "Does not say whether a person who is on the call intercepts it by recording"],
            ["Digital Personal Data Protection Act, 2023", "Covers personal data held in digital form. Its main duties begin on 13 May 2027.", "Does not mention call recording by name"],
            ["The right to privacy, in court rulings", "Two High Court rulings we read refused recordings made without consent", "The rulings we found are about families, not a shop and its customer"],
            ["Your own regulator, if you have one", "Finance and other regulated trades may have extra rules", "Ask your regulator. We have not covered those here."],
          ],
        },
      ],
    },
    {
      id: "courts",
      heading: "The courts do not all agree",
      blocks: [
        {
          kind: "p",
          text: "In 2007 the Andhra Pradesh High Court looked at a husband who had secretly recorded his wife's calls with other people. It held that this was illegal, that it broke her right to privacy, and that the recordings [could not be used in court](https://indiankanoon.org/doc/1058685/). He was not a party to those calls, which matters.",
        },
        {
          kind: "p",
          text: "In July 2025 the Supreme Court went the other way on evidence. In [Vibhor Garg v. Neha](https://api.sci.gov.in/supremecourt/2021/31421/31421_2021_5_1501_62289_Judgement_14-Jul-2025.pdf) it let a husband's secret recordings of talks with his wife be considered in their divorce case. That ruling rests on a section of the evidence law about married couples. It says what a court may listen to. It does not tell a business that it may record in secret.",
        },
        {
          kind: "p",
          text: "Then in June 2026 the Telangana High Court, in another divorce case, agreed with a trial judge that [recording without the other person's consent](https://www.livelaw.in/pdf_upload/2026/07/11/94-kanaparthi-1-685842.pdf) breaches privacy, and kept the recordings out.",
        },
        {
          kind: "note",
          title: "Not settled",
          text: "We found no Indian judgment that decides whether a business may record an ordinary customer call without saying so. Anybody who tells you it is clearly fine, or clearly a crime, is going further than these rulings do.",
        },
      ],
    },
    {
      id: "privacy-law",
      heading: "What changes on 13 May 2027",
      blocks: [
        {
          kind: "p",
          text: "The privacy law was passed in 2023 but switched on in parts. The government's [notification of 13 November 2025](https://egazette.gov.in/WriteReadData/2025/267647.pdf) started the definitions and the Data Protection Board at once and gave everyone eighteen months for the main duties. A [government release of November 2026](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2336151) gives that day as 13 May 2027.",
        },
        {
          kind: "p",
          text: "A recording of a named customer, kept as a computer file, looks to us like personal data under that law. From that date, plan for these:",
        },
        {
          kind: "list",
          items: [
            "A reason you can state. The law works on consent, or on a short list of other permitted uses. One of them is data a person gave you by choice for a stated purpose, if they have not objected.",
            "A plain notice, wherever you rely on consent: what you collect, why, how to withdraw, and how to complain.",
            "Consent that is a clear yes to one purpose. Staying on the line in silence is hard to call a clear yes.",
            "A way for people to ask for their data and to have it erased.",
          ],
        },
        {
          kind: "p",
          text: "Does a spoken line at the start of a call do the job of the written notice? The rule on notices does not mention phone calls. Pair the line with a privacy page, and ask your lawyer.",
        },
      ],
    },
    {
      id: "what-to-say",
      heading: "What to tell your callers",
      blocks: [
        {
          kind: "p",
          text: "Say it early, before anything private comes up. Say why. Offer another way for those who mind.",
        },
        {
          kind: "script",
          caption: "Example of a clinic's front desk on a recorded line",
          lines: [
            { who: "Front desk", says: "Asha Clinic, good afternoon. This call is recorded so we get your booking right. How can I help?" },
            { who: "Caller", says: "I would rather not be recorded." },
            { who: "Front desk", says: "That is all right. You can come to the desk, or message us, and we will book it there." },
          ],
        },
        {
          kind: "list",
          items: [
            "Put the same thing on your website and on the wall by the phone.",
            "Decide who may listen, and keep that list short.",
            "Pick a day when old recordings are deleted.",
            "Never record a card number, a one-time password or an Aadhaar number if you can avoid it.",
          ],
        },
      ],
    },
    {
      id: "our-agent",
      heading: "How recording works with a WHYB Voice agent",
      blocks: [
        {
          kind: "p",
          text: "Every call our agent handles is recorded. You cannot turn that off for one call, and a caller who objects does not stop it. Know this before you choose us. If some of your callers must never be recorded, send those calls to a person.",
        },
        {
          kind: "p",
          text: "What you can do is say so at the start. There is a setting that has the agent announce the recording in its opening line, and a separate one for announcing that it is an AI. We suggest you keep both on. Whatever you choose, a caller who asks \"is this being recorded?\" gets a true answer. No instruction you write can change that.",
        },
        {
          kind: "p",
          text: "You can listen to a call and read what was said on its page, and you can run a caller's request for erasure from your own screen. How we handle recordings is in our [privacy policy](/legal/privacy) and [data processing addendum](/legal/dpa).",
        },
      ],
    },
  ],
  sources: [
    { label: "The Telecommunications Act, 2023, section 42, Gazette of India", href: "https://egazette.gov.in/WriteReadData/2023/250880.pdf", read: "2026-12-23" },
    { label: "Department of Telecommunications, notification bringing section 42 and others into force on 26 June 2024", href: "https://eservices.dot.gov.in/sites/default/files/circular-notifications/Notification%20for%20enforcement%20of%20sections%20of%20the%20Telecommunications%20Act%202023.pdf", read: "2026-12-23" },
    { label: "The Digital Personal Data Protection Act, 2023, sections 4 to 7, 11 and 12", href: "https://www.meity.gov.in/static/uploads/2024/06/2bf1f0e9f04e6fb4f8fef35e82c42aa5.pdf", read: "2026-12-23" },
    { label: "Ministry of Electronics and IT, notification G.S.R. 843(E) on when the Act starts, 13 November 2025", href: "https://egazette.gov.in/WriteReadData/2025/267647.pdf", read: "2026-12-23" },
    { label: "Digital Personal Data Protection Rules, 2025, rules 1 and 3", href: "https://egazette.gov.in/WriteReadData/2025/267650.pdf", read: "2026-12-23" },
    { label: "Press Information Bureau, on consent managers and the 13 May 2027 date, November 2026", href: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2336151", read: "2026-12-23" },
    { label: "Supreme Court of India, Vibhor Garg v. Neha, 2025 INSC 829, 14 July 2025", href: "https://api.sci.gov.in/supremecourt/2021/31421/31421_2021_5_1501_62289_Judgement_14-Jul-2025.pdf", read: "2026-12-23" },
    { label: "Andhra Pradesh High Court, Rayala M. Bhuvaneswari v. Nagaphanender Rayala, 20 December 2007", href: "https://indiankanoon.org/doc/1058685/", read: "2026-12-23" },
    { label: "Telangana High Court, Kanaparthi Ganga Srinivas v. Indoori Sravani, 18 June 2026 (copy hosted by LiveLaw)", href: "https://www.livelaw.in/pdf_upload/2026/07/11/94-kanaparthi-1-685842.pdf", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/guides/is-ai-calling-legal-in-india", "/security", "/trust"],
  closing: "Tell your callers, then get on with helping them",
  legal: true,
};
