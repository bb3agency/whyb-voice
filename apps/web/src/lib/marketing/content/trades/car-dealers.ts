import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "car-dealers",
  vertical: "automobile",
  name: "Car dealers and workshops",
  title: "AI voice agent for car dealerships and workshops",
  description:
    "How a phone agent handles a dealership's two desks: test drives and new enquiries for sales, bookings, pickup and \"is my car ready\" calls for service.",
  heading: "AI voice agent for car dealers",
  answer: "It books test drives for sales and service slots for the workshop.",
  sections: [
    {
      id: "two-desks",
      heading: "Calls it handles",
      blocks: [
        {
          kind: "p",
          text: "Sales and service can each have an agent, a script and a phone number.",
        },
        {
          kind: "table",
          caption: "One agent for sales, one for service",
          head: ["On the call", "Sales line", "Service line"],
          rows: [
            ["First question", "Which model are you looking at?", "What is the vehicle number?"],
            ["What it books", "A test drive with a day and time", "A service slot, after asking about pickup"],
            ["Never says", "The last price, or a delivery date for a colour in short supply", "What a repair will cost before a mechanic has looked"],
            ["Goes to a person", "Discount, exchange value, loan refusal", "A complaint, an accident car, a bill that went up"],
          ],
        },
        {
          kind: "p",
          text: "A small garage with one number should use the service script and let the agent take sales enquiries as messages.",
        },
      ],
    },
    {
      id: "is-it-ready",
      heading: "An example call",
      blocks: [
        {
          kind: "p",
          text: "Keep a Google Sheet with the owner's phone number, the car and its status. The agent finds the row for the caller's number and reads out the status.",
        },
        {
          kind: "script",
          caption: "An example service call to a workshop in Kukatpally, written out in English.",
          lines: [
            { who: "Agent", says: "Hello, Sai Ram Motors service desk. How can I help?" },
            { who: "Caller", says: "I gave my Swift in the morning. Is it done?" },
            { who: "Agent", says: "Let me check. The sheet says washing is finished and the final check is going on." },
            { who: "Caller", says: "So can I come now?" },
            { who: "Agent", says: "It isn't marked ready yet, so I'd wait. Shall I ask the service advisor to call you when it is?" },
          ],
        },
        {
          kind: "p",
          text: "If the car is booked under a relative's number, the agent will not find it and takes a message. Keep the sheet up to date through the day.",
        },
      ],
    },
    {
      id: "test-drives",
      heading: "Licences for test drives",
      blocks: [
        {
          kind: "p",
          text: "Under the Motor Vehicles Act, 1988, nobody may drive on a public road without a valid licence for that vehicle. The person in charge of a vehicle may not let someone without one drive it. Have the agent say, before it books, that whoever will drive must bring the original licence.",
        },
      ],
    },
    {
      id: "demo-cars",
      heading: "Bookings",
      blocks: [
        {
          kind: "list",
          items: [
            "One demo car: connect one Google Calendar. The agent reads each time as free or taken.",
            "Several demo cars on one line: the agent uses one calendar on each line, so let it note the model and let the showroom give the time.",
            "Add the drive date to what the agent writes down, and a [message and a call](/jobs/reminders) can go out the day before.",
          ],
        },
      ],
    },
    {
      id: "service-due",
      heading: "Service reminders",
      blocks: [
        {
          kind: "p",
          text: "Each month, list the owners whose last visit was about six months ago, with name, phone, car and last visit. Upload it as a [calling list](/jobs/campaigns) and use those columns in the opening line.",
        },
        {
          kind: "list",
          items: [
            "Say where the list came from and when those owners agreed to hear from you. The list does not start until you do.",
            "Leave out offers. An accessory offer turns the reminder into an advertisement.",
          ],
        },
      ],
    },
    {
      id: "when-not",
      heading: "Calls for your staff",
      blocks: [
        {
          kind: "p",
          text: "Put breakdowns on the highway through to whoever is on duty, and have the agent read out your roadside number when nobody is.",
        },
        {
          kind: "p",
          text: "With {{voice}} you pay {{price}}, counted in half minutes.",
        },
      ],
    },
  ],
  sources: [
    {
      label: "Motor Vehicles Act, 1988, sections 3 and 5, on the Tripura High Court site",
      href: "https://www.thc.nic.in/Central%20Governmental%20Acts/Motor%20Vehicles%20Act,%201988..pdf",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/jobs/campaigns", "/jobs/reminders", "/integrations"],
  closing: "Try it for your dealership",
};
