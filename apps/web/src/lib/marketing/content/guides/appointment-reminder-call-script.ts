import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "appointment-reminder-call-script",
  title: "Appointment reminder call script: 3 examples",
  description:
    "Three reminder call scripts you can copy, for a clinic, a salon and a home service visit, with what to say to a yes, a no, a new time and no answer.",
  heading: "Appointment reminder call scripts",
  answer:
    "Say who is calling, say the day and time, and ask one question: are you still coming? Call the day before, so an empty slot can still be filled. Below are three scripts and what to do with each answer.",
  sections: [
    {
      id: "scripts",
      heading: "Three scripts to copy",
      blocks: [
        {
          kind: "p",
          text: "Change the names and times. All three are written examples, not recordings of real calls.",
        },
        {
          kind: "script",
          caption: "Example 1: a clinic, and the patient is coming",
          lines: [
            { who: "Clinic", says: "Good afternoon, am I speaking with Lakshmi? This is Sri Sai Clinic, about your visit tomorrow." },
            { who: "Lakshmi", says: "Yes." },
            { who: "Clinic", says: "You are booked for tomorrow, Thursday, at 10:30 in the morning. Will you be able to come?" },
            { who: "Lakshmi", says: "Yes, I will come." },
            { who: "Clinic", says: "Good. Please bring your old reports and come ten minutes early. See you tomorrow." },
          ],
        },
        {
          kind: "script",
          caption: "Example 2: a salon, and the customer wants another time",
          lines: [
            { who: "Salon", says: "Hello Priya, this is Glow Salon. You have a hair colour booking tomorrow at 5 in the evening. Does that still suit you?" },
            { who: "Priya", says: "I am stuck at work. Can I come on Saturday?" },
            { who: "Salon", says: "Saturday has 11 in the morning and 4 in the afternoon. Which is easier?" },
            { who: "Priya", says: "Four o'clock." },
            { who: "Salon", says: "So Saturday at 4 for hair colour, and tomorrow's booking is dropped. Is that right?" },
            { who: "Priya", says: "Yes, thank you." },
          ],
        },
        {
          kind: "script",
          caption: "Example 3: an AC service visit, where someone must be at home",
          lines: [
            { who: "Service desk", says: "Hello, this is CoolCare. Our technician is coming tomorrow between 2 and 4 to service your AC. Will somebody be at home?" },
            { who: "Customer", says: "Yes, my father will be there." },
            { who: "Service desk", says: "Thank you. Is the address still the second floor, opposite the water tank?" },
            { who: "Customer", says: "Yes." },
            { who: "Service desk", says: "He will call this number when he is close. If anything changes, please call us back." },
          ],
        },
        {
          kind: "note",
          title: "Say less in a clinic call",
          text: "Somebody else may pick up the phone. Until you know you have the patient, say only the clinic's name and that you are calling about a visit. Do not name the doctor's speciality, the test or the illness.",
        },
      ],
    },
    {
      id: "when",
      heading: "When to call",
      blocks: [
        {
          kind: "table",
          caption: "A simple plan by type of booking",
          head: ["Booking", "When to remind", "Why"],
          rows: [
            ["Clinic, salon, class", "The day before, late morning or afternoon", "You can still offer the slot to someone else"],
            ["Home or site visit", "The day before, then a short call when the person leaves", "Someone has to be at the door"],
            ["Booked weeks ago", "Two or three days before, then the day before", "They may need to move work or travel"],
            ["Booked today for today", "No reminder call", "They have not forgotten"],
          ],
        },
      ],
    },
    {
      id: "answers",
      heading: "What to do with each answer",
      blocks: [
        {
          kind: "table",
          caption: "Four answers, by a person at the desk and by our agent",
          head: ["They say", "At your desk", "What our agent does"],
          rows: [
            ["Yes", "Mark it confirmed and end the call", "Writes the result on the customer's record with a short summary of the call"],
            ["No", "Thank them, ask once if they want another day, free the slot", "Records that they are not coming. A booking kept in WHYB Voice is cancelled, so the slot is free again."],
            ["Another time", "Offer two times and repeat the one they choose", "With your Google Calendar connected, looks for a free time and moves the booking to it. If it is not connected, it notes the time they want and says your team will confirm."],
            ["No answer", "Try once more at another hour, then send a message", "For a reminder, tries again as often as you set, up to three more times, only between 9 am and 9 pm"],
          ],
        },
        {
          kind: "note",
          title: "Your calendar follows",
          text: "A booking the agent moves or cancels is moved or removed in your Google Calendar too. An event with no phone number in it is not a booking to us, so someone on your side changes that one.",
        },
        {
          kind: "p",
          text: "Anyone who says \"do not call me\" goes on your do-not-call list during that call. If a person is upset, or has a medical question, the agent should not try to answer.",
        },
      ],
    },
    {
      id: "with-an-agent",
      heading: "What our agent does",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "It needs the booking", body: "Bookings come from a call, from your Google Calendar, from a list, or are typed in on your Appointments page." },
            { title: "Then it calls", body: "It calls each person before their time and asks if they are coming. You choose how long before, how often it tries again, or no call at all." },
            { title: "A WhatsApp can go for other dates", body: "For a date that is not a booking, a ready-made reminder sends a WhatsApp at 10 am the day before and calls three hours later. You need an approved message, and the customer must have agreed to hear from you on WhatsApp." },
          ],
        },
        {
          kind: "p",
          text: "Keep offers out of the call. Add \"and we have a discount this week\" and it becomes a sales call, with different rules. The [reminders page](/jobs/reminders) lists what you control, and [the rules page](/trust) covers the checks.",
        },
        {
          kind: "p",
          text: "For money that is due, use the [payment reminder scripts](/guides/payment-reminder-call-script).",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-30",
  related: ["/jobs/reminders", "/guides/payment-reminder-call-script", "/business-types", "/trust"],
  closing: "Try it on your own phone",
};
