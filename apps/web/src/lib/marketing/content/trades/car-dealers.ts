import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "car-dealers",
  vertical: "automobile",
  name: "Car dealers and workshops",
  title: "AI voice agent for car dealerships and workshops",
  description:
    "How a phone agent handles a dealership's two desks: test drives and new enquiries for sales, bookings, pickup and \"is my car ready\" calls for service.",
  heading: "An AI voice agent for car dealerships, one line for sales and one for service",
  answer:
    "An AI voice agent for a car dealership works as two desks. On the sales line it notes the model, exchange car and timing, and books a test drive. On the service line it books the car in, asks about pickup, and tells an owner whether the car is ready by reading your job sheet. It gives no repair estimate and no final on-road price.",
  sections: [
    {
      id: "two-desks",
      heading: "Two callers who should not share one script",
      blocks: [
        {
          kind: "p",
          text: "Somebody choosing a car is happy to chat. Somebody whose car is on your ramp is not. They have taken an auto to work, they were told four o'clock, and nobody picks up at the workshop because everybody is under a bonnet. Put both on one number with one script and each gets the wrong opening question.",
        },
        {
          kind: "table",
          caption: "How to split a dealership's phone work",
          head: ["What we compare", "Sales line", "Service line"],
          rows: [
            ["First question", "Which model are you looking at?", "What is the vehicle number?"],
            ["Good result", "A test drive with a day and time", "A slot, or an answer about today's job"],
            ["Never says", "The last price, or a delivery date for a colour in short supply", "What the repair will cost before a mechanic has looked"],
            ["Hands to a person", "Discount, exchange value, loan refusal", "A complaint, an accident car, a bill that went up"],
          ],
        },
        {
          kind: "p",
          text: "Each line can have its own agent, script and phone number, while both agents know the same address, hours and model list. A small garage with one number should pick the service script and let the agent take sales enquiries as messages.",
        },
      ],
    },
    {
      id: "is-it-ready",
      heading: "\"Is my car ready?\" can be answered from a sheet",
      blocks: [
        {
          kind: "p",
          text: "This is the call a workshop gets most and enjoys least, and it needs no conversation at all. Keep a Google Sheet with the owner's phone number, the car and its status. The agent finds the row that matches the number the person is ringing from and tells them what the status column says.",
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
            { who: "Caller", says: "Yes. And how much is the bill?" },
            { who: "Agent", says: "I don't have the bill here. The advisor will tell you on that call." },
            { who: "Caller", says: "Tell him the left indicator was also not working." },
            { who: "Agent", says: "I'll note the left indicator for him. Thank you for telling us." },
          ],
        },
        {
          kind: "p",
          text: "Two limits to know. Somebody ringing from one phone about a car booked under a relative's number will not be found, and the agent takes a message instead. And the sheet is only as fresh as the last person who touched it. If your advisors update it once at closing time, do not offer this at all.",
        },
      ],
    },
    {
      id: "test-drives",
      heading: "Test drives: ask about the licence on the phone",
      blocks: [
        {
          kind: "p",
          text: "Under the Motor Vehicles Act, 1988, nobody may drive on a public road without a valid licence for that vehicle, and the person in charge of a vehicle may not let somebody without one drive it. A dealer lending a demo car is squarely in that position. So the agent should say, before it books, that whoever will drive must bring the original licence.",
        },
        {
          kind: "steps",
          items: [
            { title: "Give each demo car its own calendar", body: "A car can be in one place at a time, which is just how the agent reads a Google Calendar: free or taken. If you have one demo car per showroom, one calendar will do." },
            { title: "Set the length honestly", body: "If a drive takes twenty minutes and papers take ten, book forty-five, or the third visitor of the evening waits." },
            { title: "Ask one buying question", body: "Is there a car to exchange? The answer tells your salesperson what to have ready." },
            { title: "Remind them the day before", body: "Add the drive date as a date in what the agent writes down, and a [message and a call](/jobs/reminders) can follow from it." },
          ],
        },
        {
          kind: "p",
          text: "One agent works from one calendar on each line. If you run several demo cars from the same desk, let the agent take the model and the wish, and let the showroom give the time.",
        },
      ],
    },
    {
      id: "service-due",
      heading: "Service reminders that do not sound like a sales call",
      blocks: [
        {
          kind: "p",
          text: "Your own service records already say who is due. Each month, make a list of owners whose last visit was about six months ago, with columns for name, phone, car and last visit. Upload it as a [calling list](/jobs/campaigns) and use those columns in the opening line, so that Ramesh hears about his own i20 and the month he last came.",
        },
        {
          kind: "list",
          items: [
            "Say where the list came from and when those owners agreed to hear from you. The list does not start without that.",
            "Keep to one subject. Add an accessory offer and a reminder turns into an advertisement.",
            "Let people say \"I sold that car\". It is a common answer, and your team should fix the record.",
            "Spread a big list over several days, so the workshop can take the bookings it brings.",
          ],
        },
      ],
    },
    {
      id: "when-not",
      heading: "When a person should pick up",
      blocks: [
        {
          kind: "p",
          text: "A breakdown on the highway needs a human voice and a tow number, not a booking. Set the agent to put those callers through to whoever is on duty, and to read out your roadside number when nobody is. A luxury showroom with ten callers a day should also keep its own staff on the phone, since the talk is part of what it sells. For a busy multi-brand workshop, the sum is short: with {{voice}} you pay {{price}}, counted in half minutes, and most status calls are brief.",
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
  updated: "2026-12-23",
  related: ["/jobs/campaigns", "/jobs/reminders", "/integrations"],
  closing: "Let the phone answer itself while the bonnet is open",
};
