import type { PlacePageCopy } from "../types";

export const page: PlacePageCopy = {
  slug: "vijayawada",
  name: "Vijayawada",
  title: "AI calling agent for Vijayawada workshops and shops",
  description:
    "For Vijayawada businesses: what a phone agent should ask a lorry owner who needs a part, and how to set it up for Dasara and the Gunadala feast.",
  heading: "AI calling agent in Vijayawada",
  answer: "It answers your workshop or shop in Telugu, Hindi or English.",
  sections: [
    {
      id: "auto-nagar",
      heading: "What it asks",
      blocks: [
        {
          kind: "p",
          text: "An agent for a vehicle business starts with vehicle, type, work needed, registration and pickup. For a parts counter in Auto Nagar, add these:",
        },
        {
          kind: "table",
          caption: "Details to add for a spares or body-building shop",
          head: ["Ask for", "Why your counter wants it"],
          rows: [
            ["Make, model and year", "The same part name fits several lorries"],
            ["Number stamped on the old part", "It settles most doubts when there is no photo"],
            ["How many, and by which day", "A stranded lorry needs an answer before a stock order"],
            ["Town, and which transport office", "The parcel may be going out of the city"],
            ["Who will pay, owner or driver", "The person calling may not be the one who decides"],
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
          caption: "An example call to an invented lorry spares shop, in English. The agent does not guess at stock or price.",
          lines: [
            { who: "Agent", says: "Big Wheel Lorry Spares, good afternoon. Which vehicle is it for?" },
            { who: "Driver", says: "A twelve-wheeler, 2019. The clutch plate is gone. Do you have one?" },
            { who: "Agent", says: "The counter has to check that. Is there a number stamped on the old plate?" },
            { who: "Driver", says: "Yes, it ends in 4 4 7. I have to unload tomorrow morning." },
            { who: "Agent", says: "Ending 4 4 7, and it is urgent. Shall I put you through to the counter now?" },
          ],
        },
        {
          kind: "p",
          text: "Use \"vehicle off the road\" as the rule for reaching a person at once, and choose who takes those calls. For photos, have it give out your WhatsApp number.",
        },
      ],
    },
    {
      id: "festival-dates",
      heading: "Dates to plan for",
      blocks: [
        {
          kind: "table",
          caption: "Gatherings listed by the district administration",
          head: ["When", "What happens", "What callers will want to know"],
          rows: [
            ["9, 10 and 11 February", "The Gunadala church festival. The district puts it at 13 to 15 lakh visitors.", "Are you open, and can a vehicle reach you?"],
            ["Three days in the month of Ashadha", "Shakambhari at the Kanaka Durga temple", "Temple-side shops: timings and stock"],
            ["Ten days, usually in October", "Dasara on Indrakeeladri, with pilgrims bathing in the Krishna", "Rooms, food, parking, and whether an order will still go out"],
          ],
        },
        {
          kind: "p",
          text: "The February dates stay the same each year. Dasara moves: in 2026 it was listed for 11 to 20 October, so take next year's dates from the temple.",
        },
      ],
    },
    {
      id: "dasara-plan",
      heading: "How to prepare for Dasara",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Two weeks before", body: "Write your festival hours into what the agent knows, with the dates." },
            { title: "When the police announce diversions", body: "Add one sentence on which side to come from and where to leave a vehicle." },
            { title: "On days you shut", body: "Put them on your holiday list, and your campaigns will call nobody that day. Incoming calls are still answered, and callers hear that you are closed if you tick it there." },
            { title: "The morning after", body: "Take the festival lines out." },
          ],
        },
      ],
    },
    {
      id: "wholesale",
      heading: "Orders after closing",
      blocks: [
        {
          kind: "p",
          text: "If you sell to shops in other towns, [forward the calls you do not pick up](/guides/forward-your-number-to-an-ai-agent). The agent takes the order as a list: shop name, town, items, quantity, transport. Your staff confirm rate and credit in the morning.",
        },
      ],
    },
    {
      id: "language-and-limits",
      heading: "Languages your callers speak",
      blocks: [
        {
          kind: "p",
          text: "By mother tongue, the 2011 census found about 89 Telugu speakers in every 100 people in the city and its outgrowths, 8 Urdu and fewer than 2 Hindi. Give the agent Telugu as its main language, and add Hindi and English for drivers passing through. We do not offer Urdu.",
        },
      ],
    },
    {
      id: "your-staff",
      heading: "Calls for your staff",
      blocks: [
        {
          kind: "p",
          text: "Bargaining, complaints about a repair, and the cost of a job before a mechanic has looked. {{voice}} costs {{price}}, in half-minute steps.",
        },
      ],
    },
  ],
  sources: [
    {
      label: "NTR District administration, St. Mary's Church, Gunadala",
      href: "https://ntr.ap.gov.in/festival/st-marys-s-church-gunadala/",
      read: "2026-12-23",
    },
    {
      label: "NTR District administration, Dasara and Shakambhari festivals",
      href: "https://ntr.ap.gov.in/festival/dasara-shakambhari-festivals/",
      read: "2026-12-23",
    },
    {
      label: "Incredible India, Ministry of Tourism, Dussehra in Andhra Pradesh (2026 dates)",
      href: "https://www.incredibleindia.gov.in/en/festivals-and-events/andhra-pradesh/dussehra-festival",
      read: "2026-12-23",
    },
    {
      label: "Census of India 2011, table C-16, mother tongue by town, Andhra Pradesh (both Vijayawada entries added together)",
      href: "https://censusindia.gov.in/nada/index.php/catalog/10254",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/industries/car-dealers", "/industries/hotels", "/jobs/receptionist", "/guides/forward-your-number-to-an-ai-agent"],
  closing: "Try it in Vijayawada",
};
