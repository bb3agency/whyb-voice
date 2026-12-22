import type { PlacePageCopy } from "../types";

export const page: PlacePageCopy = {
  slug: "hyderabad",
  name: "Hyderabad",
  title: "AI voice agent in Hyderabad: one number, three languages",
  description:
    "Telugu, Hindi and English callers on one Hyderabad number: census figures for seven areas, which language to greet in, how the agent switches, and no Urdu.",
  heading: "An AI voice agent in Hyderabad can take Telugu, Hindi and English on one number",
  answer:
    "One phone agent can serve a Hyderabad business whose callers use Telugu, Hindi and English on the same number. You choose the main language it greets in and add the other two. It changes when a caller asks, or after two full sentences in another language. Choose the greeting by where your customers live. It does not speak Urdu, which matters a great deal in the old city.",
  sections: [
    {
      id: "area-by-area",
      heading: "Two mandals a short ride apart can be different phone markets",
      blocks: [
        {
          kind: "p",
          text: "The 2011 census recorded every person's mother tongue. For Hyderabad district as a whole, Telugu and Urdu came out level at 43 per cent each. The mandal rows in the same table are more useful.",
        },
        {
          kind: "table",
          caption: "Mother tongue in 2011, share of people in each mandal. We worked out the percentages from the census counts and rounded them.",
          head: ["Mandal", "Telugu", "Urdu", "Hindi group"],
          rows: [
            ["Charminar", "7%", "90%", "2%"],
            ["Golconda", "28%", "63%", "6%"],
            ["Nampally", "35%", "17%", "33%"],
            ["Secunderabad", "64%", "13%", "10%"],
            ["Serilingampally", "74%", "11%", "8%"],
            ["Ameerpet", "78%", "4%", "12%"],
            ["Uppal", "85%", "6%", "5%"],
          ],
        },
        {
          kind: "p",
          text: "Read it with care. The count is fifteen years old, and Serilingampally and Uppal were in the old Rangareddy district then. The Hindi group includes languages such as Marwari and Lambadi. And people may ring a shop in a different language from the one they speak at home.",
        },
      ],
    },
    {
      id: "switching",
      heading: "How it follows a caller from one language to another",
      blocks: [
        {
          kind: "list",
          items: [
            "It greets in the main language, every time.",
            "A hello, an okay or a few English words do not move it. That matters here, because Telugu on a Hyderabad phone is already full of English words.",
            "It changes when the caller asks for another language, or speaks two full sentences running in it.",
            "It uses only the languages you added. An agent given Telugu alone stays in Telugu and says so if asked for Hindi.",
          ],
        },
      ],
    },
    {
      id: "sample-call",
      heading: "The watchman speaks Hindi, the workshop speaks Telugu",
      blocks: [
        {
          kind: "script",
          caption: "An example call, written out in English, to an invented motor rewinding shop whose agent greets in Telugu.",
          lines: [
            { who: "Agent", says: "(in Telugu) Sri Balaji Motor Works, hello. What has happened to the motor?" },
            { who: "Caller", says: "(in Hindi) Brother, do you speak Hindi? I am the watchman at the apartments." },
            { who: "Agent", says: "(in Hindi) Yes, Hindi is fine. Is it the borewell motor or the one that fills the tank?" },
            { who: "Caller", says: "(in Hindi) Tank one. It hums and does not turn. Forty flats have no water." },
            { who: "Agent", says: "(in Hindi) I will note that. Do you know the horsepower? It is on the metal plate." },
            { who: "Caller", says: "(in Hindi) It says five." },
            { who: "Agent", says: "(in Hindi) Five horsepower. Where are the apartments, and who approves the repair?" },
            { who: "Caller", says: "(in Hindi) Uppal, behind the ring road bus stop. The secretary approves. He speaks only Telugu." },
            { who: "Agent", says: "(in Hindi) Give me his name and number, and I will note that he should be called in Telugu." },
          ],
        },
        {
          kind: "p",
          text: "The caller asked for Hindi, so the agent changed at once. The useful question was who approves the repair. The caller and the payer may prefer different languages, so add a detail called person to call and ask for it every time.",
        },
      ],
    },
    {
      id: "set-up",
      heading: "Setting up the one number",
      blocks: [
        {
          kind: "table",
          caption: "Which language to greet in, for three kinds of Hyderabad business",
          head: ["Your callers", "Greet in", "Also add"],
          rows: [
            ["Families and shops in mainly Telugu areas such as Uppal", "Telugu", "Hindi and English"],
            ["A mixed trade, as around Nampally", "The language most callers start in", "The other two"],
            ["Company offices and people new to the city", "English", "Telugu and Hindi"],
          ],
        },
        {
          kind: "p",
          text: "Your customers keep one number to remember, and you keep one script. After each call the agent writes down the language spoken, or both when the caller mixed two. Look at those entries after two weeks. If most calls move away from the greeting, change the main language.",
        },
        {
          kind: "p",
          text: "Before you go live, make a test call that starts in Telugu and moves to Hindi halfway. Give a name, a flat number and a price after the change, and check what was written down. We publish no accuracy figure, so this call is your evidence.",
        },
      ],
    },
    {
      id: "urdu",
      heading: "If your customers speak Urdu, read this first",
      blocks: [
        {
          kind: "p",
          text: "We offer no Urdu, and Hindi is not Urdu under another name. Some customers may be comfortable in Hindi for timings or an order, but we have not measured that. Let five regular customers try it, and ask them to tell you honestly how it felt.",
        },
        {
          kind: "p",
          text: "For a shop near Charminar the fair answer may be to keep a person on the phone, and use the agent only when nobody can pick up. If a colleague speaks Urdu, put that person first among those the agent may ring, with the hours they work.",
        },
      ],
    },
    {
      id: "numaish",
      heading: "A plan for the Numaish weeks",
      blocks: [
        {
          kind: "p",
          text: "The All India Industrial Exhibition fills the Nampally grounds for 46 days. The government's festival site lists its 2023 edition from 1 January to 15 February, 4 pm to 11 pm, and counts over 20 lakh visitors in 2020. Check this year's dates with the Exhibition Society.",
        },
        {
          kind: "steps",
          items: [
            { title: "Before it opens", body: "Put your stall number, the nearest gate and your main shop's hours in the agent's facts." },
            { title: "Every evening", body: "Forward the calls you do not answer. It can pick up at 10.30 at night, though it makes no calls after 9 pm." },
            { title: "At the counter", body: "When a visitor asks for a call, note the date and that they agreed. A box of visiting cards is not a calling list." },
            { title: "The week after", body: "Have the agent call the people who asked, and take the stall details out of its facts." },
          ],
        },
      ],
    },
  ],
  sources: [
    {
      label: "Census of India 2011, table C-16, population by mother tongue, Andhra Pradesh (district and mandal rows)",
      href: "https://censusindia.gov.in/nada/index.php/catalog/10193",
      read: "2026-12-23",
    },
    {
      label: "Utsav, Ministry of Tourism: All India Industrial Exhibition, 2023 listing",
      href: "https://utsav.gov.in/view-event/all-india-industrial-exhibition-1",
      read: "2026-12-23",
    },
    {
      label: "Hyderabad district, Government of Telangana: industries, including motor rewinding among its common small trades",
      href: "https://hyderabad.telangana.gov.in/?p=2748",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/telugu", "/guides/choosing-a-telugu-ai-voice-agent", "/industries/home-services", "/jobs/receptionist"],
  closing: "One number on the board, whichever language they ring in",
};
