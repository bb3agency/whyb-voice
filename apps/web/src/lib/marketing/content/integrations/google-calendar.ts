import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "google-calendar",
  service: "Google Calendar",
  logo: "google_calendar",
  does: "Finds a free time and books the caller during the call.",
  group: "during-the-call",
  title: "Phone agent that books into Google Calendar",
  description:
    "A phone agent can check your Google Calendar for free time and book the caller during the call. How to connect it, what Google asks, and what it will not do.",
  heading: "Book callers into Google Calendar",
  answer:
    "The agent offers up to three free times and books the one the caller picks, inside the hours you set. A booking changed in WHYB Voice or in your calendar is changed in both.",
  sections: [
    {
      id: "on-a-call",
      heading: "An example call",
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
            { who: "Agent", says: "You are booked for tomorrow at six thirty for tooth pain." },
          ],
        },
        {
          kind: "p",
          text: "The time is checked again at the moment of booking. If someone took it seconds earlier, the agent says so and offers another. The new event has the caller's name as its title, when we know it, and their number inside.",
        },
      ],
    },
    {
      id: "connect",
      heading: "How to set it up",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Sign in with Google", body: "On Integrations, press Connect Google Calendar and choose the Google account that holds your diary. Only the account owner can do this." },
            { title: "Set up bookings", body: "Under Used on calls, add an integration and choose Take bookings. Clinics see it as Book appointments." },
            { title: "Set your times", body: "Choose the length, from 15 minutes to 2 hours, then your days and your hours in Indian time." },
            { title: "Choose your agents", body: "Switch it on for one agent, or for all of them." },
            { title: "Make a test booking", body: "Do it from the agent's page. Look for it in Google Calendar, then delete it there." },
          ],
        },
      ],
    },
    {
      id: "permission",
      heading: "What Google asks you",
      blocks: [
        {
          kind: "p",
          text: "[Google describes](https://developers.google.com/workspace/calendar/api/auth) the permission for adding bookings as one to view and edit events on your calendars. This is all we do with it.",
        },
        {
          kind: "table",
          caption: "What WHYB Voice does in your calendar",
          head: ["Action", "Does it happen"],
          rows: [
            ["See when you are busy", "Yes, to find free times"],
            ["Add an event", "Yes, for each booking"],
            ["Read your events", "Yes, to find bookings. We keep only those made with WHYB Voice and events with a time and a phone number"],
            ["Change or delete a booking", "Yes, when it is changed or cancelled in WHYB Voice or by the person on a call"],
            ["Change or delete your other events", "No"],
          ],
        },
        {
          kind: "p",
          text: "Google reviews apps that ask to add events. If [a notice about that review](https://support.google.com/cloud/answer/7454865?hl=en) appears when you connect, ask us where it stands before you go on. With no calendar connected, the agent can still note the time a caller prefers.",
        },
      ],
    },
    {
      id: "per-campaign",
      heading: "Change it for one campaign",
      blocks: [
        {
          kind: "p",
          text: "Open the phone line or campaign, find Integrations and press Customise. You can give it another calendar, a longer visit or shorter hours. Use the shared settings undoes it.",
        },
      ],
    },
    {
      id: "wont",
      heading: "What it does not do",
      blocks: [
        {
          kind: "list",
          items: [
            "Move or cancel a booking for somebody else. It finds the booking by the phone number of the call.",
            "Send a Google invitation or email. The time is confirmed aloud, and a written confirmation needs [WhatsApp](/integrations/whatsapp).",
            "Put two people in one slot. A slot with anything in it counts as full, so give each doctor a calendar.",
            "Book a time that has passed or is outside your hours.",
            "Know about leave you did not add. Mark the day as busy and it stops offering it.",
          ],
        },
      ],
    },
    {
      id: "failure",
      heading: "If it stops working",
      blocks: [
        {
          kind: "p",
          text: "If Google is slow, or our access was removed, the agent says it could not book. It notes the day and time for your team, and you see it under Needs attention. If the account says Needs reconnecting, press Reconnect. Your settings stay.",
        },
        {
          kind: "p",
          text: "To end it, press Disconnect, or remove our access from [your Google Account](https://support.google.com/accounts/answer/13533235?hl=en). Bookings already made stay in your calendar.",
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
  updated: "2026-12-29",
  related: ["/jobs/receptionist", "/jobs/reminders", "/integrations/whatsapp", "/integrations/property-portals"],
  closing: "Connect Google Calendar",
};
