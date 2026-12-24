import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "hubspot",
  service: "HubSpot",
  logo: "hubspot",
  does: "Knows your contacts by phone number and updates them after a call.",
  group: "after-the-call",
  title: "Connect an AI phone agent to HubSpot contacts",
  description:
    "What a phone agent reads from HubSpot, what it writes to a contact, how to connect it, and why your phone number format in HubSpot matters. Contacts only.",
  heading: "Connect your agent to HubSpot",
  answer:
    "The agent finds the contact by phone number, uses the name and saves what it learned. Unknown callers become new contacts. Deals, tickets and companies stay with your team.",
  sections: [
    {
      id: "before-you-start",
      heading: "Check your phone numbers first",
      blocks: [
        {
          kind: "p",
          text: "We ask HubSpot for a contact whose Phone number or Mobile phone number equals the caller's, once as ten digits and once with +91 in front. A number stored with a dash or a gap may not match. The caller then becomes a second contact.",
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
          text: "Use one style, +91 and ten digits. [HubSpot says](https://developers.hubspot.com/docs/api-reference/latest/crm/search-the-crm) it keeps a standard copy of each number for searching, so other styles may be found too. We have not proved that with a live account, so test with one of your own contacts.",
        },
      ],
    },
    {
      id: "read-write",
      heading: "What it reads and saves",
      blocks: [
        {
          kind: "list",
          items: [
            "Reads: first name, last name, email and lifecycle stage of the one matching contact.",
            "Saves: the phone number, and the properties you choose, such as city or a budget property you made.",
            "Leaves alone: deals, companies, tickets, lists, marketing emails, owners and other contacts.",
            "Does not delete or merge contacts.",
          ],
        },
      ],
    },
    {
      id: "connect-hubspot",
      heading: "How to set it up",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Get the right logins", body: "You need the owner's login here, and a HubSpot user who may approve apps for your HubSpot account." },
            { title: "Approve the connection", body: "Press Connect HubSpot on Integrations. HubSpot shows what we want: to see and change contacts. If the box says Not available yet, ask us to turn it on." },
            { title: "Turn on recognition", body: "Choose Know who is calling and pick HubSpot as the place to look." },
            { title: "Turn on saving", body: "Choose Save callers to Zoho or HubSpot. List each detail with the property's internal name, in small letters, which HubSpot shows in the property's own settings." },
            { title: "Test with a known contact", body: "Call from the phone of someone already in HubSpot. If a second contact appears, fix the number's format." },
          ],
        },
      ],
    },
    {
      id: "timing",
      heading: "When it runs",
      blocks: [
        {
          kind: "p",
          text: "When the agent calls a contact, it checks HubSpot first and waits up to three seconds. With no reply, the call goes ahead without the name. On incoming calls it checks after the greeting.",
        },
        {
          kind: "p",
          text: "It saves during the call. HubSpot workflows that start on a new contact or a changed property may then run, so look through them first.",
        },
        {
          kind: "p",
          text: "The summary is written after the call. To add it as a note on the contact, use a Follow-up on call end that runs the save again. Pip can prepare it for you.",
        },
      ],
    },
    {
      id: "scope",
      heading: "Change it for one campaign",
      blocks: [
        {
          kind: "p",
          text: "You allow agents one by one. New campaigns and lines of an allowed agent start with HubSpot on. The ones you already run stay as they were until you switch it on there.",
        },
      ],
    },
    {
      id: "stops",
      heading: "If it stops working",
      blocks: [
        {
          kind: "p",
          text: "Calls carry on. The agent collects the same details, and you find them in the leads list. The account is marked Needs reconnecting, most often because someone removed the app in HubSpot. Sign in again and your earlier settings are used.",
        },
        {
          kind: "p",
          text: "A wrong property name also stops a save. The error is listed against the agent's action, where you can correct the name. Contacts from the days in between are not sent later by themselves.",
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
  updated: "2026-12-24",
  related: ["/integrations/zoho-crm", "/integrations/google-sheets", "/jobs/lead-call", "/security"],
  closing: "Connect HubSpot",
};
