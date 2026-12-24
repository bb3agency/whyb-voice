import type { PlacePageCopy } from "../types";

export const page: PlacePageCopy = {
  slug: "visakhapatnam",
  name: "Visakhapatnam",
  title: "AI calling agent in Visakhapatnam for out-of-town callers",
  description:
    "Vizag speaks Telugu, but patients and tourists call from elsewhere. What a phone agent should ask them, the dates that matter, and its limits.",
  heading: "AI calling agent in Visakhapatnam",
  answer: "It answers callers from the city and outside it in Telugu, Hindi or English.",
  sections: [
    {
      id: "travellers",
      heading: "What it asks",
      blocks: [
        {
          kind: "p",
          text: "Many callers live elsewhere. The Tata Memorial Centre's cancer hospital here says it serves patients from Andhra Pradesh, Odisha, Chhattisgarh, Jharkhand and Telangana. Add these questions for people who are travelling:",
        },
        {
          kind: "list",
          items: [
            "Which town are you starting from?",
            "What time do you reach Visakhapatnam, and by train, bus or car?",
            "When must you leave again?",
            "How many are coming, and is anyone elderly or unwell?",
            "Which number will work while you travel?",
          ],
        },
        {
          kind: "p",
          text: "Tell the agent to offer nothing that falls outside their arrival and departure.",
        },
      ],
    },
    {
      id: "sample-call",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "An example call to an invented diagnostic centre, written out in English. The caller is in Rayagada, in Odisha.",
          lines: [
            { who: "Agent", says: "(in Telugu) Good evening, Bluehill Diagnostics. How can I help?" },
            { who: "Caller", says: "(in Hindi) I don't know Telugu. Can you talk in Odia?" },
            { who: "Agent", says: "(in Hindi) Not in Odia, I'm sorry. I can speak Hindi or English." },
            { who: "Caller", says: "(in Hindi) Hindi, then. My father needs an abdomen scan on Thursday. We reach by ten and leave at five." },
            { who: "Agent", says: "(in Hindi) Thursday at 11.30 is free. Shall I book it?" },
            { who: "Caller", says: "(in Hindi) Yes. Should he come without eating?" },
            { who: "Agent", says: "(in Hindi) Our staff must tell you that, after seeing the doctor's note. Shall I ask them to call you tomorrow morning?" },
          ],
        },
        {
          kind: "p",
          text: "The question about eating goes to a person, because the agent must not give medical advice. See our page on [clinics](/industries/clinics).",
        },
      ],
    },
    {
      id: "odia",
      heading: "Languages your callers speak",
      blocks: [
        {
          kind: "p",
          text: "Nine in ten people in Visakhapatnam gave Telugu as their mother tongue in 2011. Have the agent greet in Telugu, and add Hindi and English.",
        },
        {
          kind: "p",
          text: "We do not offer Odia. In 2011 it was the mother tongue of about 1 per cent in Visakhapatnam Urban mandal, 35 per cent in Araku Valley mandal and 58 per cent in Dumbriguda. If a large share of your callers speak only Odia, do not buy this for that line.",
        },
      ],
    },
    {
      id: "calendar",
      heading: "Dates to plan for",
      blocks: [
        {
          kind: "table",
          caption: "Local dates, and what to add to the agent's facts",
          head: ["When", "What happens", "What to prepare"],
          rows: [
            ["End of January", "Araku's winter festival. The 2026 one ran from 29 January to 1 February", "Drivers and lodges: write down which days are full"],
            ["15 April to 14 June", "The yearly 61-day ban on marine fishing. Check the notice each year", "Suppliers of ice, nets and engine parts: [call boat owners](/jobs/campaigns) you already supply, if they agreed to calls"],
            ["Around the Ashadha full moon", "The Giri Pradakshina walk around Simhachalam hill. It fell on 28 July in 2026", "Shops on the route: say if you are hard to reach that day, and when to come"],
          ],
        },
      ],
    },
    {
      id: "port-and-steel",
      heading: "Port and steel businesses",
      blocks: [
        {
          kind: "list",
          items: [
            "It suits a transport office, workshop or labour contractor that gets new enquiries while everyone is at a site. It notes the company, the job and the date.",
            "It cannot say where a container is or whether a truck has crossed the gate, unless your own system is connected to answer.",
          ],
        },
      ],
    },
    {
      id: "hours",
      heading: "Calls for your staff",
      blocks: [
        {
          kind: "p",
          text: "Tender rates, an accident at a site and detention charges need the person who can decide. The agent answers at any hour, but it puts a caller through only while someone on your list is on duty.",
        },
        {
          kind: "p",
          text: "Talk time with {{voice}} is {{price}}. If nearly all your customers live nearby and walk in, start with missed calls alone.",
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
      label: "Alluri Sitharama Raju district: tourism, for the winter festival",
      href: "https://allurisitharamaraju.ap.gov.in/tourism-2/",
      read: "2026-12-23",
    },
    {
      label: "Visakhapatnam district, Fisheries Department: fishing ban (page dated 2019)",
      href: "https://visakhapatnam.ap.gov.in/fisheriesdept/",
      read: "2026-12-23",
    },
    {
      label: "Incredible India, Ministry of Tourism: Simhachalam Giri Pradakshina",
      href: "https://www.incredibleindia.gov.in/en/festivals-and-events/andhra-pradesh/simhachalam-giri-pradakshina",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/industries/clinics", "/industries/hotels", "/jobs/campaigns", "/jobs/receptionist"],
  closing: "Try it in Visakhapatnam",
};
