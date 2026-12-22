import type { PlacePageCopy } from "../types";

export const page: PlacePageCopy = {
  slug: "vijayawada",
  name: "Vijayawada",
  title: "AI calling agent for Vijayawada workshops and shops",
  description:
    "For Vijayawada businesses: what a phone agent should ask a lorry owner who needs a part, and how to set it up for Dasara and the Gunadala feast.",
  heading: "An AI calling agent for Vijayawada, from Auto Nagar to the Dasara crowd",
  answer:
    "In Vijayawada, an AI calling agent earns its place in two spots: a workshop or parts counter where nobody has a free hand, and any shop whose hours and roads change when pilgrims fill the city. It answers in Telugu, Hindi or English, writes down what the caller needs, and passes the job to your staff.",
  sections: [
    {
      id: "auto-nagar",
      heading: "At a parts counter, the vehicle comes before the price",
      blocks: [
        {
          kind: "p",
          text: "Vijayawada has a whole estate built around vehicles. The state's capital region plan says Auto Nagar was among the first in India developed only for servicing them, and that most units there still do that work. An older central government profile, with figures from about 2011, counts 798 working units in the Vijayawada Auto Nagar and 743 more in the one at Kanuru.",
        },
        {
          kind: "p",
          text: "For a caller, that means many similar shops to try. An agent for a vehicle business starts with vehicle, type, work needed, registration and pickup. For a parts counter, add the rows below.",
        },
        {
          kind: "table",
          caption: "Details worth adding for a spares or body-building shop",
          head: ["Ask for", "Why your counter wants it"],
          rows: [
            ["Make, model and year", "The same part name fits several lorries"],
            ["Number stamped on the old part", "It settles most doubts without a photo"],
            ["How many, and by which day", "A stranded lorry and a stock order are different jobs"],
            ["Town, and which transport office", "The parcel may be going out of the city"],
            ["Who will pay, owner or driver", "The person ringing is often not the one who decides"],
          ],
        },
      ],
    },
    {
      id: "sample-call",
      heading: "A driver rings with a broken part in his hand",
      blocks: [
        {
          kind: "script",
          caption: "An example call to an invented lorry spares shop, in English. The agent does not guess at stock or price.",
          lines: [
            { who: "Agent", says: "Big Wheel Lorry Spares, good afternoon. Which vehicle is it for?" },
            { who: "Driver", says: "A twelve-wheeler, 2019. The clutch plate is gone. Do you have one?" },
            { who: "Agent", says: "The counter has to check that. Is there a number stamped on the old plate?" },
            { who: "Driver", says: "Yes, it ends in 4 4 7. The rest is rubbed off." },
            { who: "Agent", says: "Ending 4 4 7, noted. Where is the lorry now?" },
            { who: "Driver", says: "Near Nandigama. I have to unload tomorrow morning." },
            { who: "Agent", says: "So it is urgent. Shall I put you through to the counter now?" },
            { who: "Driver", says: "Talk to my owner about money. I'll give you his number." },
            { who: "Agent", says: "Please tell me, and I'll read it back to you." },
          ],
        },
        {
          kind: "p",
          text: "\"Vehicle off the road\" is a good rule for reaching a person at once. Choose who takes those calls and during which hours. At other times the agent notes a request to ring back. It cannot see a picture, so if your counter works from photos, have it give out your WhatsApp number.",
        },
      ],
    },
    {
      id: "festival-dates",
      heading: "Mark these days before you write any script",
      blocks: [
        {
          kind: "table",
          caption: "Gatherings listed by the district administration, and what to prepare",
          head: ["When", "What happens", "What callers will want to know"],
          rows: [
            ["9, 10 and 11 February", "The Gunadala church festival. The district puts it at 13 to 15 lakh visitors.", "Are you open, and can a vehicle reach you?"],
            ["Three days in the month of Ashadha", "Shakambhari at the Kanaka Durga temple", "Temple-side shops: timings and stock"],
            ["Ten days, usually in October", "Dasara on Indrakeeladri, with pilgrims bathing in the Krishna", "Rooms, food, parking, and whether an order will still go out"],
          ],
        },
        {
          kind: "p",
          text: "The February dates stay the same each year. Dasara moves: in 2026 it was listed for 11 to 20 October, so take next year's dates from the temple. Gunadala also draws people at Christmas, on 1 January, on Good Friday and at Easter, and is fuller from Friday to Sunday.",
        },
      ],
    },
    {
      id: "dasara-plan",
      heading: "A Dasara plan in four moves",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Two weeks before", body: "Write your festival hours into what the agent knows, with the actual dates. \"Shorter hours during the festival\" is no use to a caller." },
            { title: "When the police announce diversions", body: "Add one sentence on how to reach you: which side to come from and where to leave a vehicle. Change it when the route changes." },
            { title: "On days you shut", body: "Put them on your holiday list, and none of your campaigns will ring anybody that day. Incoming calls are still answered." },
            { title: "The morning after", body: "Take the festival lines out, or a caller in November will hear about October." },
          ],
        },
        {
          kind: "p",
          text: "If you run a hotel near the temple or the station, add nights, number of guests and arrival time. The agent should not promise darshan times, tickets or a parking place. Those belong to the temple and the police.",
        },
      ],
    },
    {
      id: "wholesale",
      heading: "Wholesalers: let shopkeepers order when their own shutter is down",
      blocks: [
        {
          kind: "p",
          text: "If your buyers are shops in other towns, they may only think of stock after closing, when your godown is dark as well. [Forward the calls you do not pick up](/guides/forward-your-number-to-an-ai-agent) and the agent can take the order as a list: shop name, town, items, quantity, transport. Your staff confirm rate and credit in the morning. An order it has written down is a request, not a bill.",
        },
      ],
    },
    {
      id: "language-and-limits",
      heading: "Telugu first, and Hindi where drivers need it",
      blocks: [
        {
          kind: "p",
          text: "By mother tongue, the 2011 census found about 89 Telugu speakers in every 100 people in the city and its outgrowths, 8 Urdu and fewer than 2 Hindi. That describes residents, not lorries passing through. Give the agent Telugu as its main language and add Hindi and English. It greets in Telugu, and changes when a driver asks for Hindi or simply keeps talking in it. We do not offer Urdu.",
        },
        {
          kind: "p",
          text: "Do not use an agent to bargain, to settle a complaint about a repair, or to say what a job will cost before a mechanic has looked. And if your phone rings five times a day and you always reach it, you do not need one. Otherwise, {{voice.clear}} costs {{price.clear}}, in half-minute steps.",
        },
      ],
    },
  ],
  sources: [
    {
      label: "AP Capital Region Development Authority, draft plan, chapter 4, Dimensions of Growth (vehicle industry section)",
      href: "https://crda.ap.gov.in/APCRDADOCS/DETAILED_DRAFTPLAN/Chapter%204%20-%20Dimensions%20of%20Growth.pdf",
      read: "2026-12-23",
    },
    {
      label: "Ministry of MSME, Brief Industrial Profile of Krishna District, industrial estates table (from APIIC)",
      href: "https://dcmsme.gov.in/dips/krishna%20profile_ap.pdf",
      read: "2026-12-23",
    },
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
  updated: "2026-12-23",
  related: ["/industries/car-dealers", "/industries/hotels", "/jobs/receptionist", "/guides/forward-your-number-to-an-ai-agent"],
  closing: "Keep both hands on the job while the phone is answered",
};
