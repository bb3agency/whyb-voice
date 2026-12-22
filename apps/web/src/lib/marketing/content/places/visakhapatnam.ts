import type { PlacePageCopy } from "../types";

export const page: PlacePageCopy = {
  slug: "visakhapatnam",
  name: "Visakhapatnam",
  title: "AI calling agent in Visakhapatnam for out-of-town callers",
  description:
    "Vizag speaks Telugu, but patients and tourists ring from elsewhere. What a phone agent should ask them, the dates that matter, and its limits.",
  heading: "In Visakhapatnam, set the agent up for the caller who is still travelling",
  answer:
    "A Telugu agent suits Visakhapatnam itself, where nine in ten people gave Telugu as their mother tongue in 2011. The harder calls come from outside: a family travelling from Odisha for treatment, or a group planning Araku. Let the agent reply in Hindi and English too, and have it ask where the person is coming from and when they arrive.",
  sections: [
    {
      id: "travellers",
      heading: "Who rings from outside the city",
      blocks: [
        {
          kind: "p",
          text: "Take hospitals first. The Tata Memorial Centre's cancer hospital here says it serves patients from Andhra Pradesh, Odisha, Chhattisgarh, Jharkhand and Telangana, and that it registered more than 7,000 new cases in 2023. A family travelling that far may also need a scan, a room and a taxi, and each can start with a call from home.",
        },
        {
          kind: "p",
          text: "Holidays are the second stream. Araku Valley is about 115 km away, so a day there is a long drive that needs arranging.",
        },
        {
          kind: "list",
          items: [
            "Which town are you starting from, and are you already on the way?",
            "What time do you reach Visakhapatnam, and by train, bus or car?",
            "When must you leave again?",
            "How many are coming, and is anyone elderly or unwell?",
            "Which number will work while you travel?",
          ],
        },
        {
          kind: "p",
          text: "A local caller can drop in tomorrow. A traveller cannot. Add arrival and departure to the details the agent writes down, and tell it to offer nothing that falls outside them.",
        },
      ],
    },
    {
      id: "sample-call",
      heading: "One day in the city, one scan to fit into it",
      blocks: [
        {
          kind: "script",
          caption: "An example call to an invented diagnostic centre, written out in English. The caller is in Rayagada, in Odisha.",
          lines: [
            { who: "Agent", says: "(in Telugu) Good evening, Bluehill Diagnostics. How can I help?" },
            { who: "Caller", says: "(in Hindi) I don't know Telugu. Can you talk in Odia?" },
            { who: "Agent", says: "(in Hindi) Not in Odia, I'm sorry. I can speak Hindi or English." },
            { who: "Caller", says: "(in Hindi) Hindi, then. My father needs an abdomen scan on Thursday. We are coming only for that day." },
            { who: "Agent", says: "(in Hindi) When do you reach the city, and when is your train back?" },
            { who: "Caller", says: "(in Hindi) We reach by ten. The train back is at five." },
            { who: "Agent", says: "(in Hindi) Thursday at 11.30 is free. That leaves you the afternoon. Shall I book it?" },
            { who: "Caller", says: "(in Hindi) Yes. Should he come without eating?" },
            { who: "Agent", says: "(in Hindi) Our staff must tell you that, after seeing the doctor's note. Shall I ask them to ring you tomorrow morning?" },
            { who: "Caller", says: "(in Hindi) Please. After nine." },
            { who: "Agent", says: "(in Hindi) Tomorrow after nine. Do bring the doctor's note and his old reports on Thursday." },
          ],
        },
        {
          kind: "p",
          text: "The agent asked about arrival before it offered any time. The question about eating went to a person, because the agent must not give medical advice. Our page on [clinics](/industries/clinics) says more about that line.",
        },
      ],
    },
    {
      id: "odia",
      heading: "Odia is the gap we cannot fill",
      blocks: [
        {
          kind: "p",
          text: "In the census mandal called Visakhapatnam Urban, Odia was the mother tongue of about 1 per cent in 2011. In Araku Valley mandal it was 35 per cent, and in Dumbriguda 58 per cent. Both are now in Alluri Sitharama Raju district.",
        },
        {
          kind: "p",
          text: "Here the agent greets in Telugu, with Hindi and English added. An Odia caller who manages in one of these can be served, as in the call above. If a colleague speaks Odia, put them first on the hand-over list for the hours they work. If a large share of your callers speak only Odia, do not buy this for that line.",
        },
      ],
    },
    {
      id: "calendar",
      heading: "Dates to put in the agent's facts",
      blocks: [
        {
          kind: "table",
          caption: "Local dates, and what they change on a business phone",
          head: ["When", "What happens", "What to prepare"],
          rows: [
            ["End of January", "Araku's winter festival. The 2026 one ran from 29 January to 1 February", "Drivers and lodges: write down which days are full"],
            ["15 April to 14 June", "The yearly 61-day ban on marine fishing. Check the notice each year", "Suppliers of ice, nets and engine parts: call your own boat-owner customers before it lifts and ask what they need ready"],
            ["Around the Ashadha full moon", "The Giri Pradakshina walk around Simhachalam hill. It fell on 28 July in 2026", "Shops on the route: say if you are hard to reach that day, and when to come instead"],
          ],
        },
        {
          kind: "p",
          text: "The district counts 63 coastal villages, 24 fish processing plants and 18 ice plants. A list of boat owners you already supply is a fair one to call, provided you record where it came from and when they agreed. [Campaign calls](/jobs/campaigns) go out between 9 am and 9 pm only.",
        },
      ],
    },
    {
      id: "port-and-steel",
      heading: "Port and steel work: use it for the first call only",
      blocks: [
        {
          kind: "p",
          text: "The port handled a record 91.17 million tonnes in 2025-26, and the steel plant is the district's largest industrial project. A phone agent suits only a small part of that trade.",
        },
        {
          kind: "list",
          items: [
            "Good use: a transport office, a workshop or a labour contractor that gets new enquiries while everyone is out at a site. It notes the company, the job and the date.",
            "Poor use: \"where is my container\" or \"has the truck crossed the gate\". It cannot know unless your own system is connected to answer.",
            "Wrong use: rates for a tender, an accident at a site, or a dispute over detention charges. Those need the person who can decide.",
          ],
        },
      ],
    },
    {
      id: "hours",
      heading: "Settle your evening hours before anything else",
      blocks: [
        {
          kind: "p",
          text: "Somebody planning a journey may only ring at night, after work. The agent answers at any hour, but it puts a caller through only while someone on your list is on duty. So name one person for the evening and fill in their hours.",
        },
        {
          kind: "p",
          text: "Talk time with {{voice.clear}} is {{price.clear}}. If nearly all your customers live nearby and walk in, start with missed calls alone, or do not start yet.",
        },
      ],
    },
  ],
  sources: [
    {
      label: "Homi Bhabha Cancer Hospital and Research Centre, Visakhapatnam: about the hospital",
      href: "https://hbchrcv.tmc.gov.in/About",
      read: "2026-12-23",
    },
    {
      label: "Census of India 2011, mother tongue by district and mandal (table C-16, Andhra Pradesh)",
      href: "https://censusindia.gov.in/nada/index.php/catalog/10193",
      read: "2026-12-23",
    },
    {
      label: "Alluri Sitharama Raju district: tourism, for the distance to Araku and the winter festival",
      href: "https://allurisitharamaraju.ap.gov.in/tourism-2/",
      read: "2026-12-23",
    },
    {
      label: "Alluri Sitharama Raju district: history, for the mandals that moved from Visakhapatnam",
      href: "https://allurisitharamaraju.ap.gov.in/history/",
      read: "2026-12-23",
    },
    {
      label: "Visakhapatnam district, Fisheries Department: fishing ban, villages and plants (page dated 2019)",
      href: "https://visakhapatnam.ap.gov.in/fisheriesdept/",
      read: "2026-12-23",
    },
    {
      label: "Incredible India, Ministry of Tourism: Simhachalam Giri Pradakshina",
      href: "https://www.incredibleindia.gov.in/en/festivals-and-events/andhra-pradesh/simhachalam-giri-pradakshina",
      read: "2026-12-23",
    },
    {
      label: "Akashvani News, 9 May 2026: Visakhapatnam Port Authority cargo in 2025-26",
      href: "https://newsonair.gov.in/visakhapatnam-port-authority-records-highest-ever-cargo-throughput-of-91-17-mmts-in-fy-2025-26/",
      read: "2026-12-23",
    },
    {
      label: "Visakhapatnam district: economy, for the steel plant (page dated 2022)",
      href: "https://visakhapatnam.ap.gov.in/economy/",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/industries/clinics", "/industries/hotels", "/jobs/campaigns", "/jobs/receptionist"],
  closing: "Ask where they are coming from before you offer a time",
};
