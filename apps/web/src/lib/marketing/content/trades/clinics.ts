import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "clinics",
  vertical: "clinic",
  name: "Clinics",
  title: "AI receptionist for clinics: bookings, not medical advice",
  description:
    "How a phone agent answers a clinic's line: booking a doctor's slot, handling a worried caller, and the medical questions it must leave to the doctor.",
  heading: "AI receptionist for clinics",
  answer: "It books visits, tells callers your timings and fees, and leaves medical questions to the doctor.",
  sections: [
    {
      id: "who-rings",
      heading: "Calls it handles",
      blocks: [
        {
          kind: "table",
          caption: "What people call a clinic about, and who finishes it",
          head: ["The call", "What the agent does", "Who finishes it"],
          rows: [
            ["I want to see the doctor", "Asks the reason, finds a free time, books it", "The agent"],
            ["Is the doctor in today? What is the fee?", "Answers from the facts you gave it", "The agent"],
            ["Is my report ready?", "Takes the name and test, tells your team", "Your staff"],
            ["Can I take this tablet with that one?", "Says the doctor will advise, passes the question on", "The doctor"],
            ["Someone has collapsed", "Tells them at once to call the emergency number", "Emergency services"],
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
          caption: "An example call to a children's clinic at 8:40 in the evening, written out in English.",
          lines: [
            { who: "Agent", says: "Hello, this is the children's clinic in Guntur. How can I help you?" },
            { who: "Caller", says: "My daughter has had a fever since yesterday. Should I give her another dose?" },
            { who: "Agent", says: "I can't advise on medicine. The doctor has to do that. If you feel she can't wait until morning, please take her to the nearest hospital now. Or shall I book the first free time tomorrow, 9:20?" },
            { who: "Caller", says: "Please do. Her name is Anaya, she is four." },
            { who: "Agent", says: "Anaya is booked for 9:20 tomorrow morning. I will pass on that you asked about the dose." },
          ],
        },
        {
          kind: "p",
          text: "Have your doctor read each line it may say about symptoms before you go live.",
        },
      ],
    },
    {
      id: "advice",
      heading: "What it never says",
      blocks: [
        {
          kind: "p",
          text: "India's Telemedicine Practice Guidelines, issued in March 2020, cover registered doctors who treat patients by phone, video or chat. They say that platforms built on artificial intelligence are \"not allowed to counsel the patients\" or prescribe, and that only a registered medical practitioner may. Software may support the doctor, but the advice has to come from the doctor directly.",
        },
        {
          kind: "list",
          items: [
            "It names no condition and suggests no medicine or treatment, even when the caller pushes.",
            "It does not remember a caller from one call to the next.",
          ],
        },
        {
          kind: "note",
          title: "Add your emergency words first",
          text: "Write down which number a caller in danger should call and which hospital is nearest.",
        },
      ],
    },
    {
      id: "calendar",
      heading: "Bookings",
      blocks: [
        {
          kind: "p",
          text: "Connect the doctor's Google Calendar and set the visit length and booking hours. The agent offers only free times inside them.",
        },
        {
          kind: "list",
          items: [
            "Two doctors with their own phone lines: point each line at that doctor's calendar.",
            "Two doctors on one line: the agent notes the preferred doctor and time, and your desk confirms it.",
            "Tokens with no fixed times: do not connect a calendar. The agent takes the name and says when tokens start.",
          ],
        },
        {
          kind: "p",
          text: "When a patient wants another time, the agent moves the booking to a free one. You see every change on your Appointments page.",
        },
      ],
    },
    {
      id: "first-week",
      heading: "How to set it up",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Start with evenings", body: "Keep your clinic number and forward it to the agent after closing." },
            { title: "Read each call in the morning", body: "Look for any place the agent came close to advising, and tighten the script." },
            { title: "Add the busy hour", body: "Forward the calls your desk does not pick up." },
            { title: "Check the reminder calls", body: "Patients with a booking get a [reminder call](/jobs/reminders) before the visit. Set how long before on your Appointments page." },
          ],
        },
      ],
    },
    {
      id: "your-staff",
      heading: "Calls for your staff",
      blocks: [
        {
          kind: "p",
          text: "Bad news, an upset family, and an elderly patient who wants a voice they know. Give the agent your desk's number and it can put those callers through in the hours you set.",
        },
      ],
    },
  ],
  sources: [
    {
      label: "Telemedicine Practice Guidelines (March 2020), text on the National Resource Centre for EHR Standards site",
      href: "https://nrces.in/standards/telemedicine-practice-guidelines",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-30",
  related: ["/jobs/receptionist", "/jobs/reminders", "/security"],
  closing: "Try it for your clinic",
};
