import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "whatsapp",
  service: "WhatsApp",
  logo: "whatsapp",
  does: "Sends the caller your approved WhatsApp message, from your own number, after they say yes.",
  group: "during-the-call",
  title: "Send a WhatsApp message during a phone call",
  description:
    "Your phone agent asks the caller, then sends your approved WhatsApp message from your own business number. Ways to connect, who you pay, and what is not sent.",
  heading: "The caller says yes, and your WhatsApp message arrives",
  answer:
    "While talking, the agent can send a WhatsApp message from your own business number: an address, a price list, a booking note. It asks the caller first and sends only after a yes. It uses messages that WhatsApp has approved, never free text it made up on the call.",
  sections: [
    {
      id: "when",
      heading: "Good moments for a message",
      blocks: [
        {
          kind: "p",
          text: "Some things are hard to take down by ear. A location, a fee table, a list of papers to bring. Reading them aloud makes a call long, and the caller forgets half. One message fixes that.",
        },
        {
          kind: "script",
          caption: "How the agent asks, in an example call to a diagnostic centre",
          lines: [
            { who: "Caller", says: "Where is your centre exactly?" },
            { who: "Agent", says: "We are opposite the RTC complex, on the first floor. Shall I send this on WhatsApp to this number?" },
            { who: "Caller", says: "Yes, send it." },
            { who: "Agent", says: "Sent. It has the map and what to do before a fasting test." },
          ],
        },
        {
          kind: "p",
          text: "A yes is written down with the caller's own words, and checked against the transcript after the call. If they say no, that is recorded and the agent does not ask that person again for 90 days. Numbers on your do-not-call list get no message.",
        },
      ],
    },
    {
      id: "ways",
      heading: "Four ways to connect your number",
      blocks: [
        {
          kind: "table",
          caption: "Which way fits you",
          head: ["If you", "Use", "What you need"],
          rows: [
            ["Already send through AiSensy", "Your AiSensy API key", "A Live API campaign for each message"],
            ["Already send through Interakt", "Interakt's secret key (our form calls it Interakt API key)", "A plan above Starter"],
            ["Have your own Meta app", "A WhatsApp Cloud API token and phone number ID", "Somebody who knows Meta Business Settings"],
            ["Are new to WhatsApp Business", "Connect WhatsApp, signing in through Meta", "A mobile number that is not on WhatsApp yet"],
          ],
        },
        {
          kind: "note",
          title: "About signing in through Meta",
          text: "Meta has to approve us before clients can connect in this way. If your Integrations page says that connecting through Meta is not switched on yet, use a key from the list above, or ask us how far the approval has come.",
        },
      ],
    },
    {
      id: "keys",
      heading: "Where each key is found",
      blocks: [
        {
          kind: "list",
          items: [
            "AiSensy: open Manage, then API Key, and copy it. AiSensy's guide says the campaign's status must be Live before a message can go out.",
            "Interakt: open Settings, then Developer Settings, and copy the secret key. Interakt says it comes with the Growth and Advanced plans and not with Starter.",
            "Meta: in Business Settings add a system user, assign your app with Manage app, and generate a token with the business management, WhatsApp management and WhatsApp messaging permissions. Copy the phone number ID as well.",
          ],
        },
        {
          kind: "p",
          text: "A token made with Meta's 60 day option runs out, and on that day your messages stop. When you generate one, look at the expiry choices and write down the date if it has one. [Meta's steps are here](https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens).",
        },
        {
          kind: "p",
          text: "Paste the key on our Integrations page with Add a key. It is sealed and never displayed again. To change it later press Replace; nothing else needs to be set up a second time.",
        },
      ],
    },
    {
      id: "message",
      heading: "Set up the message once",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Write it as a template", body: "WhatsApp calls these templates. Meta says a review can take up to 24 hours. A plain message about the caller's own request is easier to judge than a sales pitch." },
            { title: "Add it to calls", body: "Under Used on calls choose Send a WhatsApp message and pick the approved message. With a pasted key, type its exact name and language." },
            { title: "Fill the blanks", body: "Each blank is either always the same, taken from what the caller said, or worked out by the agent from the call." },
            { title: "Say who may send it", body: "Turn it on for the agents that need it. A campaign or a phone line can use a different message, or none." },
          ],
        },
        {
          kind: "p",
          text: "The message goes only to the number on the call. A caller cannot ask the agent to send it to somebody else, and each message goes at most twice in one call.",
        },
      ],
    },
    {
      id: "cost",
      heading: "Who you pay for messages",
      blocks: [
        {
          kind: "p",
          text: "Message charges are between you and Meta, or the company you send through. We add nothing on top. The phone call itself is billed by us as usual, and the seconds spent asking the question are part of it.",
        },
      ],
    },
    {
      id: "limits",
      heading: "What it is not",
      blocks: [
        {
          kind: "list",
          items: [
            "It is not a chat bot. We do not read or answer replies. They arrive wherever you see messages for that number today.",
            "It is not a bulk sender. The agent messages people it is speaking to. A message after a missed call, or a reminder, is set up separately as a Follow-up.",
            "It does not read your chats, contacts or groups.",
          ],
        },
        {
          kind: "p",
          text: "When a message cannot go, because the key ran out or the template was paused, the agent says so and reads the main point aloud. It does not claim to have sent it. You will find the reason under Needs attention.",
        },
        {
          kind: "p",
          text: "To collect money by message, see [Razorpay payment links](/integrations/razorpay), which use the same WhatsApp connection.",
        },
      ],
    },
  ],
  sources: [
    { label: "Meta for Developers, WhatsApp access tokens", href: "https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens", read: "2026-12-23" },
    { label: "Meta for Developers, WhatsApp message templates", href: "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview", read: "2026-12-23" },
    { label: "AiSensy, API reference docs", href: "https://aisensy.com/tutorials/api-reference-docs", read: "2026-12-23" },
    { label: "Interakt Help, Where to find API key in Interakt", href: "https://support.interakt.ai/portal/en/kb/articles/where-to-find-api-key-in-interakt", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/integrations/razorpay", "/integrations/google-calendar", "/jobs/reminders"],
  closing: "Let the address and the price list go by themselves",
};
