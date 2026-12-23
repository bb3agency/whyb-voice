import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "google-calendar",
  service: "Google Calendar",
  logo: "google_calendar",
  does: "Reads when you are free and books the caller into an open slot while they are on the line.",
  group: "during-the-call",
  title: "Phone agent that books into Google Calendar",
  description:
    "A phone agent can check your Google Calendar for free time and book the caller during the call. How to connect it, what Google asks, and what it will not do.",
  heading: "Callers get booked into your Google Calendar while they talk",
  answer:
    "The agent looks at your Google Calendar, offers up to three free times, and writes the booking when the caller picks one. It only books inside the hours you set. It never moves, edits or cancels anything already in your calendar, so changes to a booking still come to you.",
  sections: [
    {
      id: "on-a-call",
      heading: "What it sounds like",
      blocks: [
        {
          kind: "script",
          caption: "An example call to a dental clinic in Kakinada (in Telugu, given in English)",
          lines: [
            { who: "Caller", says: "I want to see the doctor tomorrow evening." },
            { who: "Agent", says: "Let me look. Tomorrow I have five o'clock, five thirty and six thirty. Which one suits you?" },
            { who: "Caller", says: "Six thirty." },
            { who: "Agent", says: "And what is it for, so the doctor knows?" },
            { who: "Caller", says: "Tooth pain, upper left." },
            { who: "Agent", says: "You are booked for tomorrow at six thirty for tooth pain. Please come ten minutes early." },
          ],
        },
        {
          kind: "p",
          text: "Behind that, the slot is checked a second time at the moment of booking. If your receptionist filled six thirty by hand a few seconds earlier, the agent says it has gone and offers another. In your calendar a new event appears with the reason as its title and the caller's number inside.",
        },
      ],
    },
    {
      id: "connect",
      heading: "Connecting your calendar",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Sign in with Google", body: "On the Integrations page press Connect Google Calendar and choose the Google account that holds the diary. Only the account owner in WHYB Voice can do this." },
            { title: "Set up bookings", body: "Under Used on calls, add an integration and choose Take bookings. Clinics see it as Book appointments." },
            { title: "Say how you work", body: "Choose the length, from 15 minutes to 2 hours, your days, and your hours in Indian time." },
            { title: "Let an agent use it", body: "Switch it on for one agent, or for every agent." },
            { title: "Try it", body: "From the agent's page make a test booking, look for it in Google Calendar, then delete it there." },
          ],
        },
      ],
    },
    {
      id: "permission",
      heading: "What Google will ask you, and what we do with it",
      blocks: [
        {
          kind: "p",
          text: "[Google describes](https://developers.google.com/workspace/calendar/api/auth) the permission for adding bookings as one to view and edit events on your calendars. The agent needs it to write a booking into the diary. This is everything our program does with it.",
        },
        {
          kind: "table",
          caption: "What the agent does in your calendar, and what it never does",
          head: ["Action", "Does it happen"],
          rows: [
            ["See when you are busy", "Yes, to find free times"],
            ["Add an event", "Yes, when a caller books"],
            ["Read the event it just added", "Yes, to be sure it was saved"],
            ["Read the titles of your other events", "No"],
            ["Change or delete your events", "No"],
          ],
        },
        {
          kind: "p",
          text: "Google reviews apps that ask to add events. If [a notice about that review](https://support.google.com/cloud/answer/7454865?hl=en) appears when you connect, ask us where it stands before you go on. Without a calendar the agent can still take the caller's preferred time as a note.",
        },
      ],
    },
    {
      id: "per-campaign",
      heading: "Two doctors, two diaries",
      blocks: [
        {
          kind: "p",
          text: "The shared set-up covers most businesses. When one phone line or campaign needs something else, open it, find Integrations and press Customise. You can give it another calendar, a longer visit or shorter hours. The screen then shows what differs, and Use the shared settings undoes it.",
        },
        {
          kind: "p",
          text: "One example: a clinic keeps 15 minute visits on its main line, and uses 60 minutes for a campaign that calls patients about implants. Another: a property office sends weekend site visits to the site manager's calendar.",
        },
      ],
    },
    {
      id: "wont",
      heading: "Where it stops",
      blocks: [
        {
          kind: "list",
          items: [
            "It does not cancel or shift a booking. If a caller asks, the agent notes the request and your team makes the change.",
            "It sends the caller no Google invitation or email. The time is confirmed aloud. A written confirmation needs [WhatsApp](/integrations/whatsapp).",
            "It treats a slot as full once anything is in it. If you see three patients in one slot, give each doctor a calendar, or keep tokens on paper.",
            "It cannot book a time that has passed or lies outside your hours, even when the caller presses for it.",
            "It does not know about leave you never put in the calendar. Block the day as busy and it will stop offering it.",
          ],
        },
      ],
    },
    {
      id: "failure",
      heading: "If Google does not answer",
      blocks: [
        {
          kind: "p",
          text: "The agent has a few seconds to reach your calendar. If Google is slow, or our access was removed, it does not pretend. It says it could not book, takes the day and time the person wants, and leaves it for your team. The item shows under Needs attention, and the account says Needs reconnecting. Press Reconnect and your settings are as you left them.",
        },
        {
          kind: "p",
          text: "Want to end it? Press Disconnect in WHYB Voice. You can also remove our access from [your Google Account](https://support.google.com/accounts/answer/13533235?hl=en). Bookings already made stay in your calendar because they are yours.",
        },
      ],
    },
  ],
  sources: [
    { label: "Google for Developers, Choose Google Calendar API scopes", href: "https://developers.google.com/workspace/calendar/api/auth", read: "2026-12-23" },
    { label: "Google Cloud Help, Unverified apps", href: "https://support.google.com/cloud/answer/7454865?hl=en", read: "2026-12-23" },
    { label: "Google Account Help, Manage connections with third parties", href: "https://support.google.com/accounts/answer/13533235?hl=en", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/jobs/receptionist", "/jobs/reminders", "/integrations/whatsapp", "/integrations/property-portals"],
  closing: "Put your free hours in front of every caller",
};
