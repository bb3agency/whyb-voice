import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "whatsapp",
  service: "WhatsApp",
  logo: "whatsapp",
  does: "Sends your approved message after the caller says yes.",
  group: "during-the-call",
  title: "Send a WhatsApp message during a phone call",
  description:
    "Your phone agent asks the caller, then sends your approved WhatsApp message from your own business number. Ways to connect, who you pay, and what is not sent.",
  heading: "Send a WhatsApp during a call",
  answer:
    "The agent asks the caller, then sends an address, a price list or a booking note from your own business number. It uses only messages that WhatsApp has approved.",
  sections: [
    {
      id: "when",
      heading: "An example call",
      blocks: [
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
          text: "A yes is written down in the caller's own words, and checked against the transcript after the call. A no is recorded too, and the agent does not ask that person again for 90 days. Numbers on your do-not-call list get no message.",
        },
      ],
    },
    {
      id: "ways",
      heading: "Ways to connect",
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
          title: "Signing in through Meta",
          text: "Meta has to approve us before clients can connect in this way. If your Integrations page says that connecting through Meta is not switched on yet, use a key from the list above, or ask us how far the approval has come.",
        },
      ],
    },
    {
      id: "keys",
      heading: "Where to find your key",
      blocks: [
        {
          kind: "list",
          items: [
            "AiSensy: open Manage, then API Key, and copy it. AiSensy's guide says a campaign must be Live before a message can go out.",
            "Interakt: open Settings, then Developer Settings, and copy the secret key. Interakt says it comes with the Growth and Advanced plans.",
            "Meta: in Business Settings add a system user, assign your app with Manage app, and generate a token with the business management, WhatsApp management and WhatsApp messaging permissions. Copy the phone number ID as well.",
          ],
        },
        {
          kind: "p",
          text: "A token made with Meta's 60 day option runs out, and your messages stop that day. Write down the date if yours has one. [Meta's steps are here](https://developers.facebook.com/documentation/business-messaging/whatsapp/access-tokens).",
        },
        {
          kind: "p",
          text: "Paste the key on our Integrations page with Add a key. It is not displayed again. To change it later, press Replace.",
        },
      ],
    },
    {
      id: "message",
      heading: "How to set it up",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Write your message as a template", body: "WhatsApp approves each template. Meta says a review can take up to 24 hours." },
            { title: "Add it to calls", body: "Under Used on calls choose Send a WhatsApp message and pick the approved message. With a pasted key, type its exact name and language." },
            { title: "Fill the blanks", body: "Each blank is always the same, taken from what the caller said, or worked out by the agent from the call." },
            { title: "Say who may send it", body: "Turn it on for the agents that need it. A campaign or a phone line can use a different message, or none." },
          ],
        },
        {
          kind: "p",
          text: "The message goes only to the number on the call. Each message goes at most twice in one call.",
        },
      ],
    },
    {
      id: "cost",
      heading: "What messages cost",
      blocks: [
        {
          kind: "p",
          text: "Message charges are between you and Meta, or the company you send through. We add nothing on top. The phone call is billed by us as usual.",
        },
      ],
    },
    {
      id: "limits",
      heading: "What it does not do",
      blocks: [
        {
          kind: "list",
          items: [
            "Answer replies, or show them to you. They arrive wherever you see messages for that number today. On a new number connected through Meta we look only for a STOP, and then send that person no more.",
            "Send in bulk. A message after a missed call, or a reminder, is set up separately as a Follow-up.",
            "Read your chats, contacts or groups.",
          ],
        },
      ],
    },
    {
      id: "stops",
      heading: "If it stops working",
      blocks: [
        {
          kind: "p",
          text: "A message cannot go if the key ran out or the template was paused. The agent says so and reads the main point aloud. You find the reason under Needs attention.",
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
  updated: "2026-12-30",
  related: ["/integrations/razorpay", "/integrations/google-calendar", "/jobs/reminders"],
  closing: "Connect WhatsApp",
};
