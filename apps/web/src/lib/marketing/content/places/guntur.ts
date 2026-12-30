import type { PlacePageCopy } from "../types";

export const page: PlacePageCopy = {
  slug: "guntur",
  name: "Guntur",
  title: "AI voice agent in Guntur for the chilli trade",
  description:
    "How a Guntur commission agent, cold storage or trader can use a phone agent: the yard's busy months, the daily rate question, and callers who speak Urdu.",
  heading: "AI voice agent in Guntur",
  answer: "It answers calls to your chilli business in Telugu, Hindi or English.",
  sections: [
    {
      id: "todays-rate",
      heading: "Calls about today's rate",
      blocks: [
        {
          kind: "p",
          text: "The agent does not follow the market. It knows a rate only when your office writes it down, and a change reaches the next call. Choose one of these:",
        },
        {
          kind: "list",
          items: [
            "Give a range: write the variety, lowest and highest rate, and the date. The agent says the final figure depends on seeing the lot.",
            "Give no figure: the agent says rates are told by your office, takes the variety and number of bags, and offers a call back.",
            "Give the public price: prices are also shown on e-NAM, the national market site, as the Palnadu district page points out.",
          ],
        },
        {
          kind: "note",
          title: "If nobody will update it, give no figure",
          text: "Yesterday's rate can bring a farmer to your gate with a loaded vehicle. Never let the agent say whether prices will go up or whether to hold stock.",
        },
      ],
    },
    {
      id: "who-is-calling",
      heading: "What it asks",
      blocks: [
        {
          kind: "list",
          items: [
            "Variety and number of bags.",
            "Dry or damp, in storage or still at home.",
            "Village, repeated back, since two villages can sound alike on a poor line.",
            "The day they plan to come.",
          ],
        },
      ],
    },
    {
      id: "cold-storage-call",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "An example call in English to a cold storage we made up. Only its manager can confirm space.",
          lines: [
            { who: "Agent", says: "Hello, Vennela Cold Storage. Is this about bags you have with us, or new stock?" },
            { who: "Grower", says: "New. I have 140 bags of Teja. Is there room?" },
            { who: "Agent", says: "The manager confirms space. I'll take the details for him. Which village are they coming from?" },
            { who: "Grower", says: "Near Macherla. I was thinking of Thursday." },
            { who: "Agent", says: "140 bags of Teja, from near Macherla, on Thursday. Are they fully dried?" },
            { who: "Grower", says: "Most of them. Should I sell now or keep them?" },
            { who: "Agent", says: "I can't advise you on that. I can ask the manager to call you about space and charges." },
          ],
        },
      ],
    },
    {
      id: "yard-year",
      heading: "Busy months",
      blocks: [
        {
          kind: "p",
          text: "The state agricultural university, ANGRAU, publishes how chilli arrivals at the Guntur yard rise and fall. In the table, 100 is an ordinary month, averaged over 2015 to 2021. The last column is our advice.",
        },
        {
          kind: "table",
          caption: "Chilli arrivals at Guntur by month",
          head: ["Months", "Arrivals (100 = ordinary)", "What to set up"],
          rows: [
            ["February and March", "129 and 142", "The agent takes every call you cannot, all day"],
            ["April", "97", "Add questions about storage: bags, variety, how long"],
            ["May", "59", "Say which days you are closed and when you reopen"],
            ["June to August", "104, 100 and 117", "Stored bags: who wants to sell, and which lot"],
            ["September to January", "Between 83 and 96", "After closing time only, if your staff can manage the day"],
          ],
        },
      ],
    },
    {
      id: "urdu",
      heading: "Languages your callers speak",
      blocks: [
        {
          kind: "p",
          text: "Our agents speak Telugu, Hindi and English, and one agent can have all three. They do not speak Urdu. In the 2011 census, about 81 in 100 people in Guntur city and its outgrowths gave Telugu as their mother tongue and 16 gave Urdu.",
        },
        {
          kind: "p",
          text: "If you have regular customers who prefer Urdu, ask two of them to call the agent before you rely on it. More on [calls in Telugu](/telugu).",
        },
      ],
    },
    {
      id: "calling-out",
      heading: "Calls it can make",
      blocks: [
        {
          kind: "p",
          text: "It can tell growers you already deal with that you are shut on Monday. It needs a [list](/jobs/campaigns), and your word that those people are your customers, contacted you, or agreed to be called. Calls go only between 9 am and 9 pm.",
        },
      ],
    },
    {
      id: "your-staff",
      heading: "Calls for your staff",
      blocks: [
        {
          kind: "p",
          text: "Weighing disputes, late payments and quality cuts need a person who can decide. Talk time with {{voice}} is {{price}}, and a call nobody answers is free. WHYB Voice is itself a business in Guntur, Andhra Pradesh.",
        },
      ],
    },
  ],
  sources: [
    {
      label: "ANGRAU, Chilli outlook report, January to December 2021 (monthly arrivals, 2015 to 2021)",
      href: "https://angrau.ac.in/downloads/AMIC/OutlookReports/2021/3-CHILLI_January%20to%20December%202021.pdf",
      read: "2026-12-23",
    },
    {
      label: "Palnadu District administration, Chillies",
      href: "https://palnadu.ap.gov.in/district-produce/chillies/",
      read: "2026-12-23",
    },
    {
      label: "Census of India 2011, table C-16, mother tongue by town, Andhra Pradesh",
      href: "https://censusindia.gov.in/nada/index.php/catalog/10254",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/telugu", "/jobs/receptionist", "/jobs/campaigns", "/guides/choosing-a-telugu-ai-voice-agent"],
  closing: "Try it in Guntur",
};
