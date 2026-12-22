import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "hubspot",
  service: "HubSpot",
  logo: "hubspot",
  does: "Recognises HubSpot contacts by phone number and keeps the contact up to date after a call.",
  group: "after-the-call",
  title: "Connect an AI phone agent to HubSpot contacts",
  description:
    "What a phone agent reads from HubSpot, what it writes to a contact, how to connect it, and why your phone number format in HubSpot matters. Contacts only.",
  heading: "HubSpot contacts that fill themselves in from phone calls",
  answer:
    "The agent matches the phone number to a HubSpot contact, uses the name in the conversation, and writes what it learned to that contact. Unknown callers become new contacts. It works with contacts only, so deals, tickets and companies remain for your team or your HubSpot workflows to handle.",
  sections: [
    {
      id: "before-you-start",
      heading: "First, look at how your numbers are typed",
      blocks: [
        {
          kind: "p",
          text: "This matters more than any setting. We ask HubSpot for a contact whose Phone number or Mobile phone number equals the caller's, once as ten digits and once with +91 in front. A number stored with a dash or a gap may not match, and then the caller becomes a second contact.",
        },
        {
          kind: "table",
          caption: "Which stored numbers we ask for",
          head: ["In HubSpot", "Do we ask for it?"],
          rows: [
            ["+919876543210", "Yes"],
            ["9876543210", "Yes"],
            ["098765 43210", "Not in this form"],
            ["98765-43210 / 98480 12345 (two in one box)", "No"],
          ],
        },
        {
          kind: "p",
          text: "Pick one style, +91 and ten digits, and clean up the contacts that matter. [HubSpot says](https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm) it keeps a standard copy of each number for searching, so other styles may be found too. We have not proved that with a live account, so test with one of your own contacts instead of counting on it.",
        },
      ],
    },
    {
      id: "read-write",
      heading: "What is read, and what is written",
      blocks: [
        {
          kind: "list",
          items: [
            "Read: first name, last name, email and lifecycle stage of the one matching contact.",
            "Written: the phone number, and the properties you choose, such as firstname, city or a property you made for budget.",
            "Left alone: deals, companies, tickets, lists, marketing emails, owners and every other contact.",
            "Never done: deleting or merging contacts.",
          ],
        },
        {
          kind: "p",
          text: "Lifecycle stage is useful in a quiet way. You can tell the agent, in its instructions, to speak differently to a customer than to a new lead: skip the introduction, ask about the order, offer to pass them to support.",
        },
        {
          kind: "script",
          caption: "An example: an interior firm rings a contact who asked for a catalogue",
          lines: [
            { who: "Agent", says: "Hello Farhana, I am the AI assistant at Nestwood Interiors in Visakhapatnam. You had asked for our wardrobe catalogue. Did you get a chance to look?" },
            { who: "Farhana", says: "I did. I like the sliding ones, but I am worried about the budget." },
            { who: "Agent", says: "I understand. What figure do you have in mind for the bedroom?" },
            { who: "Farhana", says: "Around one and a half lakhs." },
            { who: "Agent", says: "I will note one and a half lakhs, and our designer will suggest what fits." },
          ],
        },
      ],
    },
    {
      id: "connect-hubspot",
      heading: "Connecting HubSpot",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Get the right person", body: "You need the owner's login here, and a HubSpot user who is allowed to approve apps for your HubSpot account." },
            { title: "Approve the connection", body: "Press Connect HubSpot on Integrations. HubSpot shows what we want: to see and change contacts. If the button is missing and the box says Not available yet, ask us to turn it on." },
            { title: "Turn on recognition", body: "Choose Know who is calling and pick HubSpot as the place to look." },
            { title: "Turn on saving", body: "Choose Save callers to Zoho or HubSpot, and list the details with the property's internal name beside each. A property has a label that people see and an internal name in small letters, which HubSpot shows in the property's own settings. We need the second." },
            { title: "Test with a known contact", body: "Call from the phone of somebody who is already in HubSpot. If a second contact appears, fix the number's format as above." },
          ],
        },
      ],
    },
    {
      id: "timing",
      heading: "When things happen around a call",
      blocks: [
        {
          kind: "p",
          text: "When the agent rings a contact, it checks HubSpot first and waits up to three seconds. If HubSpot has not replied, the call goes ahead without the name. For incoming calls the check follows the greeting, so nobody listens to silence.",
        },
        {
          kind: "p",
          text: "Saving is started in the middle of the conversation and finished in the background. HubSpot workflows that start when a contact is created or a property changes may then run; look through them, so that a caller does not get a welcome email you wrote for web visitors.",
        },
        {
          kind: "p",
          text: "A written summary comes only after the hang up. If you want it as a note on the contact, a Follow-up on call end can run the save again and attach it. Pip can prepare that Follow-up for you.",
        },
      ],
    },
    {
      id: "scope",
      heading: "Choosing where HubSpot is used",
      blocks: [
        {
          kind: "p",
          text: "Agents are allowed one by one. New campaigns and lines of an allowed agent start with HubSpot on, while the ones you already run stay as they were until you switch it on there. If a campaign asks something special, such as an event date, save that into its own property for that campaign alone.",
        },
      ],
    },
    {
      id: "stops",
      heading: "If the link to HubSpot breaks",
      blocks: [
        {
          kind: "p",
          text: "Calls carry on. The agent talks as it would to any new person and collects the same details, and you find them in the leads list. The account is marked Needs reconnecting, most often because someone removed the app in HubSpot. After you sign in again the earlier settings are used as before.",
        },
        {
          kind: "p",
          text: "One wrong property name can also stop a save, because HubSpot answers with an error when the property does not exist. The outcome is listed against the agent's action, where you can correct the name. Contacts from the days in between are not sent later by themselves.",
        },
        {
          kind: "p",
          text: "If you use HubSpot mainly for deals, be aware that this will not move a deal from one stage to the next. A salesperson, or a workflow on the property we fill, still has to do that. For a simple running list of calls, [Google Sheets](/integrations/google-sheets) takes less effort.",
        },
      ],
    },
  ],
  sources: [
    { label: "HubSpot Docs, CRM search", href: "https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm", read: "2026-12-23" },
    { label: "HubSpot Docs, Properties", href: "https://developers.hubspot.com/docs/api-reference/2026-03/crm/properties/guide", read: "2026-12-23" },
    { label: "HubSpot Docs, Error handling", href: "https://developers.hubspot.com/docs/api-reference/error-handling", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/integrations/zoho-crm", "/integrations/google-sheets", "/jobs/lead-call", "/security"],
  closing: "Know the caller, and leave the contact better than you found it",
};
