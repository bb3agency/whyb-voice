import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "140-and-1600-number-series",
  title: "140, 1600 and 1601 number series: who must use which",
  description:
    "140 is for promotional calls, 1600 for banks and government, 1601 for service calls in other listed sectors. Dates, who qualifies, and the gap for small firms.",
  heading: "140, 1600 and 1601 numbers: what each one is for",
  answer:
    "A 140 number is for promotional calls. A 1600 number is for service and transaction calls from banks, other financial firms and government. A 1601 number is for the same kind of call from other sectors, but only the ones TRAI has listed so far. Most small businesses cannot yet get a 1601 number.",
  sections: [
    {
      id: "three-series",
      heading: "The three series side by side",
      blocks: [
        {
          kind: "table",
          caption: "What each series is for, from TRAI's directions up to 27 November 2026",
          head: ["Starts with", "Used for", "Who uses it", "Sales talk allowed"],
          rows: [
            ["140", "Offers, advertisements, telemarketing", "Any registered business that promotes something by phone", "Yes"],
            ["1600", "Service and transaction calls", "Banks, lenders, insurers, funds, brokers and government bodies", "No"],
            ["1601", "Service and transaction calls", "Listed sectors outside finance and government", "No"],
          ],
        },
        {
          kind: "p",
          text: "If you are the one receiving the call, the prefix tells you what to expect. TRAI says 140 calls are checked against your do-not-disturb choices before they reach you. A 1600 call should be about something you already have, such as a card or a policy, and should not try to sell you anything.",
        },
        {
          kind: "note",
          title: "Why older articles say something else",
          text: "When the government [announced the 160 series in May 2024](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2022249), it gave 1601 as the prefix for financial firms. TRAI's later directions put finance and government on 1600 and gave 1601 to other sectors. Follow the later ones.",
        },
      ],
    },
    {
      id: "finance",
      heading: "Banks, insurers and brokers: the dates have passed",
      blocks: [
        {
          kind: "table",
          caption: "The day each group had to finish moving its service and transaction calls to 1600",
          head: ["Who", "Date"],
          rows: [
            ["Commercial banks", "1 January 2026"],
            ["Large NBFCs (assets above ₹5,000 crore), payments banks and small finance banks", "1 February 2026"],
            ["Mutual funds and asset managers; pension fund managers", "15 February 2026"],
            ["Entities regulated by the insurance regulator, IRDAI", "15 February 2026"],
            ["Other NBFCs, co-operative banks and regional rural banks", "1 March 2026"],
            ["Qualified stockbrokers", "15 March 2026"],
            ["Other firms registered with SEBI", "Voluntary when the direction was issued"],
          ],
        },
        {
          kind: "p",
          text: "These come from TRAI's directions of [19 November 2025](https://www.trai.gov.in/sites/default/files/2025-11/Direction_19112025_0.pdf) and [16 December 2025](https://trai.gov.in/sites/default/files/2025-12/Direction_16122025.pdf). After its date, a firm in the table may not make those calls from any other number.",
        },
        {
          kind: "p",
          text: "The Reserve Bank had already told the firms it regulates, in a [circular of 17 January 2025](https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12770), to keep service and transaction calls to 1600 numbers once those were working, and promotional calls to 140.",
        },
      ],
    },
    {
      id: "phases",
      heading: "1601: which other sectors are in",
      blocks: [
        {
          kind: "p",
          text: "TRAI is opening 1601 in steps. The number is given to the business itself, after its identity papers and its registration are checked, and it may never be used for promotion.",
        },
        {
          kind: "list",
          items: [
            "From 10 August 2026: utilities, and courier and logistics companies.",
            "From 27 November 2026: retail chains, online shops, hospitals, diagnostic labs, phone and internet companies, car sales and repair, travel agencies, airlines, food and ride apps, and loan service providers. Only companies registered in India with a yearly turnover of ₹500 crore or more in one of the last three years.",
            "Also from 27 November 2026: DTH, cable and similar TV services with at least ten lakh subscribers.",
          ],
        },
        {
          kind: "p",
          text: "Phone companies have 180 days from 27 November 2026 to move the second group. TRAI says it may add more sectors later.",
        },
      ],
    },
    {
      id: "small-business",
      heading: "What a small business does in the meantime",
      blocks: [
        {
          kind: "p",
          text: "Take a dental clinic with two chairs, a coaching centre or a property office. It is not a bank. It is far below ₹500 crore. If it rings a patient to confirm a visit, it has no service series it can apply for today.",
        },
        {
          kind: "p",
          text: "Yet TRAI's guidance to senders, repeated by the Reserve Bank as an annex to its circular, names small businesses too. It says commercial calls should come only from these special series and not from other ten-digit numbers. We found no TRAI text that says which number a small firm should use until its sector is let in. That is a real gap, and we will not pretend it is settled.",
        },
        {
          kind: "steps",
          items: [
            { title: "Sort your calls", body: "Write down which ones sell and which only inform. An offer added to a reminder turns the reminder into a promotion." },
            { title: "Take promotion out, or do it properly", body: "Offers by phone belong on 140, with registration. If you do not want that, do not sell on your calls." },
            { title: "Ask your phone company in writing", body: "Ask which number it wants you to use for service calls and whether your sector can get 1601. Keep the reply." },
            { title: "Look again every few months", body: "TRAI opened 1601 in August 2026 and widened it that November." },
          ],
        },
      ],
    },
    {
      id: "provider",
      heading: "Who gives out these numbers, and what we offer",
      blocks: [
        {
          kind: "p",
          text: "Your phone company does. A business registers first, then applies. An outside software seller cannot create a 1600 or 1601 number for a firm that does not qualify.",
        },
        {
          kind: "p",
          text: "WHYB Voice does not supply any of the three. Our agents answer and call from an ordinary ten-digit number held in your business's name, which costs {{price.number}}. That suits a business whose customers ring in, or that calls back people who asked. It does not suit a bank or an insurer, whose service calls must come from 1600, or a company that wants to run telemarketing. Answering calls needs no special series at all, because the customer is the one who dials.",
        },
        {
          kind: "p",
          text: "For the wider picture, read [what TRAI asks of automated calls](/guides/is-ai-calling-legal-in-india). If you think a call from any number is a fraud, the government asks you to report it on Chakshu at [Sanchar Saathi](https://www.sancharsaathi.gov.in).",
        },
      ],
    },
  ],
  sources: [
    { label: "TRAI, press release 164 of 2026 on the second phase of the 1601 series, 27 November 2026", href: "https://www.trai.gov.in/sites/default/files/2026-11/PR_No164of2026.pdf", read: "2026-12-23" },
    { label: "TRAI, Direction on the first phase of the 1601 series, 10 August 2026", href: "https://www.trai.gov.in/sites/default/files/2026-08/Direction_10082026.pdf", read: "2026-12-23" },
    { label: "TRAI, Direction on the 1600 series for firms regulated by RBI, SEBI and PFRDA, 19 November 2025", href: "https://www.trai.gov.in/sites/default/files/2025-11/Direction_19112025_0.pdf", read: "2026-12-23" },
    { label: "TRAI, Direction on the 1600 series for IRDAI regulated entities, 16 December 2025", href: "https://trai.gov.in/sites/default/files/2025-12/Direction_16122025.pdf", read: "2026-12-23" },
    { label: "Reserve Bank of India, circular RBI/2024-25/105 with TRAI's guidelines for senders as its annex, 17 January 2025", href: "https://www.rbi.org.in/Scripts/NotificationUser.aspx?Id=12770", read: "2026-12-23" },
    { label: "TRAI, press release 158 of 2026, on calls and do-not-disturb registrations, November 2026", href: "https://www.trai.gov.in/sites/default/files/2026-11/PR_No158of2026.pdf", read: "2026-12-23" },
    { label: "Press Information Bureau, Department of Telecommunications on the 160 series, May 2024", href: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2022249", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/guides/dlt-registration-for-calling", "/guides/is-ai-calling-legal-in-india", "/industries/insurance", "/pricing"],
  closing: "Let customers ring you, and have every call answered",
  legal: true,
};
