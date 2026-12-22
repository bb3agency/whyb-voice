import type { PlacePageCopy } from "../types";

export const page: PlacePageCopy = {
  slug: "guntur",
  name: "Guntur",
  title: "AI voice agent in Guntur for the chilli trade",
  description:
    "How a Guntur commission agent, cold storage or trader can use a phone agent: the yard's busy months, the daily rate question, and callers who speak Urdu.",
  heading: "An AI voice agent for Guntur, where the phone follows the chilli crop",
  answer:
    "If you buy, sell or store chilli in Guntur, most callers want one of three things: a rate, space, or news of their bags. An AI voice agent can give the rate you typed that morning, note the village, variety and bag count, and leave the bargaining to you. Set it up before February, when arrivals climb.",
  sections: [
    {
      id: "yard-year",
      heading: "Your year on the phone has the shape of the yard's year",
      blocks: [
        {
          kind: "p",
          text: "The state agricultural university, ANGRAU, publishes how chilli arrivals at the Guntur market committee's yard rise and fall. In the table, 100 is an ordinary month, averaged over 2015 to 2021. The last column is our advice.",
        },
        {
          kind: "table",
          caption: "Chilli arrivals at Guntur by month, and a phone plan to match",
          head: ["Months", "Arrivals (100 = ordinary)", "What to set up"],
          rows: [
            ["February and March", "129 and 142", "The agent takes every call you cannot, all day"],
            ["April", "97", "Add questions about storage: bags, variety, how long"],
            ["May", "59", "Say plainly which days you are closed and when you reopen"],
            ["June to August", "104, 100 and 117", "Stored bags: who wants to sell, and which lot"],
            ["September to January", "Between 83 and 96", "After closing time only, if your staff can manage the day"],
          ],
        },
        {
          kind: "p",
          text: "Averages hide odd years. In the 2022 figures June stood above March, so watch your own missed calls as well as the calendar. Closures move too: in 2021 the summer break ran into the Covid closure, and the market stayed shut until 6 June.",
        },
      ],
    },
    {
      id: "todays-rate",
      heading: "\"What is the rate today?\" needs a rule before it needs an agent",
      blocks: [
        {
          kind: "p",
          text: "The agent does not follow the market. It knows a rate only because somebody in your office wrote it down. What you add to its knowledge reaches the next call, and what you remove is no longer said, so the work is a two-minute habit each morning. Pick one of these and keep to it.",
        },
        {
          kind: "list",
          items: [
            "Give a range: write the variety, lowest and highest rate, and the date. The agent says it is that day's range and that the final figure depends on seeing the lot.",
            "Give no figure: the agent says rates are told by your office, takes the variety and number of bags, and promises only a call back.",
            "Send them to the public price: prices are also shown on e-NAM, the national market site, as the Palnadu district page points out.",
          ],
        },
        {
          kind: "note",
          title: "If nobody will update it, choose the second",
          text: "Yesterday's rate said with confidence can bring a farmer with a loaded vehicle to your gate. Never let the agent say whether prices will go up or whether to hold stock. That is a decision about somebody's whole season.",
        },
      ],
    },
    {
      id: "who-is-calling",
      heading: "Ask for the village early, because the caller may be far away",
      blocks: [
        {
          kind: "p",
          text: "Palnadu district names the Guntur yard as the main place its chillies are traded, and calls it Asia's largest market for dried red chilli. ANGRAU's 2021 report lists lots arriving from Kurnool, Prakasam, Badrachalam and Yemmiganur too.",
        },
        {
          kind: "p",
          text: "An agent for a farming business begins with crop, need, land and village or district. For this trade, change the list to variety, bags, dry or damp, already in storage or still at home, and the day they plan to come. Have it repeat the village name, since two villages can sound alike on a poor line.",
        },
      ],
    },
    {
      id: "cold-storage-call",
      heading: "A grower asks a cold storage for space",
      blocks: [
        {
          kind: "script",
          caption: "An example call in English to a cold storage we made up. The office has written down that space is confirmed only by its manager.",
          lines: [
            { who: "Agent", says: "Hello, Vennela Cold Storage. Is this about bags you have with us, or new stock?" },
            { who: "Grower", says: "New. I have 140 bags of Teja. Is there room?" },
            { who: "Agent", says: "The manager confirms space. I'll take the details for him. Which village are they coming from?" },
            { who: "Grower", says: "Near Macherla. I was thinking of Thursday." },
            { who: "Agent", says: "140 bags of Teja, from near Macherla, on Thursday. Are they fully dried?" },
            { who: "Grower", says: "Most of them. Should I sell now or keep them? What do you think?" },
            { who: "Agent", says: "I can't advise you on that. I can ask the manager to ring you about space and charges." },
            { who: "Grower", says: "Fine, but before evening. I have to book the lorry." },
            { who: "Agent", says: "I'll write that you need to hear before evening, so you can book the lorry." },
          ],
        },
        {
          kind: "p",
          text: "Storage is a large part of this trade. ANGRAU, quoting trade sources, put the stock in Guntur's cold storages at 55 to 58 lakh bags in May 2021, against room for 70 lakh. A wrong yes on the phone is costly, so here only the manager says it.",
        },
      ],
    },
    {
      id: "urdu",
      heading: "One resident in six has Urdu as a mother tongue. We do not speak it",
      blocks: [
        {
          kind: "p",
          text: "The 2011 census counted 6.7 lakh people in Guntur city and its outgrowths. About 81 in 100 gave Telugu as their mother tongue and 16 gave Urdu.",
        },
        {
          kind: "p",
          text: "Our agents speak Telugu, Hindi and English, and one agent can have all three. If you have regular customers who prefer Urdu, ask two of them to ring the agent before you rely on it. If it does not suit them, keep a person on that number. [What the agent does in Telugu](/telugu) is set out separately.",
        },
      ],
    },
    {
      id: "calling-out",
      heading: "Telling your own growers about a closed day",
      blocks: [
        {
          kind: "p",
          text: "The agent can also ring out, for example to tell growers you already deal with that you are shut on Monday. It needs a [list](/jobs/campaigns) with its source and the date those people agreed to be called. Calls go only between 9 am and 9 pm. Farmers who have never heard of you are not for this list.",
        },
        {
          kind: "p",
          text: "Weighing disputes, late payments and quality cuts need a person who can decide. For the rest, talk time with {{voice.clear}} is {{price.clear}}, and a call nobody answers is free. WHYB Voice is itself a business in Guntur, Andhra Pradesh.",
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
      label: "ANGRAU, Chilli outlook report, January to December 2022 (monthly arrivals in 2022)",
      href: "https://angrau.ac.in/downloads/AMIC/OutlookReports/2022/3-Chilli%20Outlook%20Report%20-%20January%20to%20December%202022.pdf",
      read: "2026-12-23",
    },
    {
      label: "ANGRAU, Chilli outlook report, January to May 2021 (closure, cold storage stock, where lots came from)",
      href: "https://angrau.ac.in/downloads/AMIC/CHILLI%20OUTLOOK%20REPORT%20-%20January%20to%20May%202021.pdf",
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
  updated: "2026-12-23",
  related: ["/telugu", "/jobs/receptionist", "/jobs/campaigns", "/guides/choosing-a-telugu-ai-voice-agent"],
  closing: "Be ready before the February lorries arrive",
};
