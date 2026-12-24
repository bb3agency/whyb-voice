import type { PlacePageCopy } from "../types";

export const page: PlacePageCopy = {
  slug: "hyderabad",
  name: "Hyderabad",
  title: "AI voice agent in Hyderabad: one number, three languages",
  description:
    "Telugu, Hindi and English callers on one Hyderabad number: census figures for seven areas, which language to greet in, how the agent switches, and no Urdu.",
  heading: "AI voice agent in Hyderabad",
  answer: "It speaks Telugu, Hindi and English on one number. It does not speak Urdu.",
  sections: [
    {
      id: "area-by-area",
      heading: "Languages your callers speak",
      blocks: [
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
          text: "The count is fifteen years old, and Serilingampally and Uppal were in the old Rangareddy district then. The Hindi group includes languages such as Marwari and Lambadi.",
        },
      ],
    },
    {
      id: "switching",
      heading: "How it changes language",
      blocks: [
        {
          kind: "list",
          items: [
            "It greets in the main language you choose.",
            "A hello, an okay or a few English words do not change it.",
            "It changes when the caller asks for another language, or speaks two full sentences running in it.",
            "It uses only the languages you added.",
          ],
        },
      ],
    },
    {
      id: "sample-call",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "An example call, written out in English, to an invented motor rewinding shop whose agent greets in Telugu.",
          lines: [
            { who: "Agent", says: "(in Telugu) Sri Balaji Motor Works, hello. What has happened to the motor?" },
            { who: "Caller", says: "(in Hindi) Brother, do you speak Hindi? I am the watchman at the apartments." },
            { who: "Agent", says: "(in Hindi) Yes, Hindi is fine. Where are the apartments, and who approves the repair?" },
            { who: "Caller", says: "(in Hindi) Uppal, behind the ring road bus stop. The secretary approves. He speaks only Telugu." },
            { who: "Agent", says: "(in Hindi) Give me his name and number, and I will note that he should be called in Telugu." },
          ],
        },
        {
          kind: "p",
          text: "The person who calls and the person who pays may prefer different languages. Add a detail called person to call, so the agent asks for it.",
        },
      ],
    },
    {
      id: "set-up",
      heading: "How to set it up",
      blocks: [
        {
          kind: "table",
          caption: "Which language to greet in",
          head: ["Your callers", "Greet in", "Also add"],
          rows: [
            ["Families and shops in mainly Telugu areas such as Uppal", "Telugu", "Hindi and English"],
            ["A mixed trade, as around Nampally", "The language most callers start in", "The other two"],
            ["Company offices and people new to the city", "English", "Telugu and Hindi"],
          ],
        },
        {
          kind: "p",
          text: "Before you go live, make a test call that starts in Telugu and moves to Hindi halfway. Give a name, a flat number and a price after the change, and check what was written down.",
        },
      ],
    },
    {
      id: "urdu",
      heading: "Callers who speak Urdu",
      blocks: [
        {
          kind: "p",
          text: "In 2011 Telugu and Urdu came out level in Hyderabad district, at 43 per cent each. Some Urdu speakers may be comfortable in Hindi, but we have not measured that.",
        },
        {
          kind: "p",
          text: "If a colleague speaks Urdu, put that person first among those the agent may call, with the hours they work.",
        },
      ],
    },
    {
      id: "numaish",
      heading: "Dates to plan for",
      blocks: [
        {
          kind: "p",
          text: "The All India Industrial Exhibition, or Numaish, fills the Nampally grounds for 46 days. Its 2023 edition was listed from 1 January to 15 February. Check this year's dates with the Exhibition Society.",
        },
        {
          kind: "steps",
          items: [
            { title: "Before it opens", body: "Add your stall number, the nearest gate and your main shop's hours to the agent's facts." },
            { title: "During the exhibition", body: "Forward the calls you do not answer. The agent answers at any hour, and makes no calls after 9 pm." },
            { title: "At the stall", body: "When a visitor asks for a call, note the date and that they agreed." },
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
  updated: "2026-12-24",
  related: ["/telugu", "/guides/choosing-a-telugu-ai-voice-agent", "/industries/home-services", "/jobs/receptionist"],
  closing: "Try it in Hyderabad",
};
