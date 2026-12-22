import type { TradePageCopy } from "../types";

export const page: TradePageCopy = {
  slug: "clinics",
  vertical: "clinic",
  name: "Clinics",
  title: "AI receptionist for clinics: bookings, not medical advice",
  description:
    "How a phone agent answers a clinic's line: booking a doctor's slot, handling a worried caller, and the medical questions it must leave to the doctor.",
  heading: "An AI receptionist for clinics that books and never diagnoses",
  answer:
    "An AI receptionist for a clinic answers the phone while your front desk is with a patient, asks why the person wants to be seen and how soon, and books a free time in the doctor's Google Calendar. It tells callers your timings, fees and address. It does not say what an illness might be or which medicine to take. Those questions go to the doctor.",
  sections: [
    {
      id: "who-rings",
      heading: "Most clinic calls come when the desk is busiest",
      blocks: [
        {
          kind: "p",
          text: "The phone rings hardest in the first hour of each session, when the same person at the desk is also taking fees and calling the next patient in. The other busy time is after closing, when a parent decides a fever cannot wait. A phone agent is most useful at those two times. In a quiet afternoon your receptionist may do it just as well.",
        },
        {
          kind: "table",
          caption: "What people ring a clinic about, and who should finish it",
          head: ["The call", "What the agent does", "Who finishes it"],
          rows: [
            ["I want to see the doctor", "Asks the reason, finds a free time, books it", "The agent"],
            ["Is the doctor in today? What is the fee?", "Answers from the facts you gave it", "The agent"],
            ["Is my report ready?", "Takes the name and test, tells your team", "Your staff"],
            ["Can I take this tablet with that one?", "Says the doctor will advise, passes the question on", "The doctor"],
            ["Someone has collapsed", "Tells them at once to ring the emergency number", "Emergency services"],
          ],
        },
      ],
    },
    {
      id: "sample-call",
      heading: "A worried parent, 8:40 in the evening",
      blocks: [
        {
          kind: "script",
          caption: "An example call to a children's clinic, written out in English. The agent refuses one question and still books the visit.",
          lines: [
            { who: "Agent", says: "Hello, this is the children's clinic in Guntur. How can I help you?" },
            { who: "Caller", says: "My daughter has had a fever since yesterday. Should I give her another dose?" },
            { who: "Agent", says: "I can't advise on medicine. The doctor has to do that. If you feel she can't wait until morning, please take her to the nearest hospital now." },
            { who: "Caller", says: "No, she is sitting up and talking. Morning is all right." },
            { who: "Agent", says: "Shall I look for a time tomorrow morning, then?" },
            { who: "Caller", says: "Yes, as early as possible." },
            { who: "Agent", says: "The first free time is 9:20. Shall I book that?" },
            { who: "Caller", says: "Please do. Her name is Sahasra, she is four." },
            { who: "Agent", says: "Sahasra is booked for 9:20 tomorrow morning. I will pass on that you asked about the dose." },
            { who: "Caller", says: "Is the clinic the one next to the bus stand?" },
            { who: "Agent", says: "Yes, on the first floor, above the medical shop. Please bring any old prescriptions." },
          ],
        },
        {
          kind: "p",
          text: "Notice that the agent did not judge how ill the child was. It left that to the mother and named the hospital as the place to go if she was worried. Have your doctor read every line the agent may say about symptoms before you go live.",
        },
      ],
    },
    {
      id: "advice",
      heading: "Medical advice stays with a doctor, by rule as well as by sense",
      blocks: [
        {
          kind: "p",
          text: "India's Telemedicine Practice Guidelines, issued in March 2020, are about registered doctors treating patients from a distance by phone, video or chat. They say that platforms built on artificial intelligence are \"not allowed to counsel the patients\" or prescribe, and that only a registered medical practitioner may. Software may support the doctor, but the advice has to come from the doctor directly.",
        },
        {
          kind: "p",
          text: "Booking a visit and reading out your timings is front desk work, not a consultation. So keep the agent there. When our assistant drafts a script for a health business, it adds a standing instruction to name no condition and suggest no medicine or treatment, even when the caller pushes. An agent for a clinic also never remembers a caller from one call to the next, because what a person told a clinic is too sensitive to bring up on a later call.",
        },
        {
          kind: "note",
          title: "Put your emergency words in first",
          text: "Before anything else, write down which number a caller in danger should ring and which hospital is nearest. The agent uses the number you give and does not make one up.",
        },
      ],
    },
    {
      id: "calendar",
      heading: "One doctor is simple. Two doctors need a decision",
      blocks: [
        {
          kind: "p",
          text: "The agent looks at one Google Calendar at a time and sees each time as free or taken. For a single doctor that is exactly right: set the visit length, say 15 minutes, and the hours you take bookings, and it offers only free times inside them. If two people ask for the same time at once, only one gets it.",
        },
        {
          kind: "list",
          items: [
            "Two doctors with their own phone lines: point each line at that doctor's calendar.",
            "Two doctors on one line: let the agent write down the preferred doctor and time, and have your desk confirm it.",
            "A token system with no fixed times: do not connect a calendar. The agent takes the name and tells people when tokens start.",
          ],
        },
        {
          kind: "p",
          text: "The agent adds bookings but does not move or delete them. When a patient rings to change a visit, it notes the new time they want and your desk moves it.",
        },
      ],
    },
    {
      id: "first-week",
      heading: "A sensible first week",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Evenings only", body: "Keep your clinic number and forward it to the agent after closing. Your desk works as before in the day." },
            { title: "Read each call in the morning", body: "Look for any place the agent came close to advising, and tighten the script." },
            { title: "Add the busy hour", body: "Forward calls your desk does not pick up, so the agent becomes the second pair of hands." },
            { title: "Then add reminders", body: "Add a detail called visit date to what the agent writes down. A [reminder](/jobs/reminders) needs a real date to count from, and the starting list has only a preferred slot in words." },
          ],
        },
        {
          kind: "p",
          text: "A person is still the right choice for bad news, for an upset family, and for an elderly patient who wants the voice they have known for ten years. Give the agent your desk's number and it can put those callers through in the hours you set.",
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
  updated: "2026-12-23",
  related: ["/jobs/receptionist", "/jobs/reminders", "/security"],
  closing: "Let your front desk look at the patient in front of them",
};
