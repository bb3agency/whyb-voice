import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "zoho-crm",
  service: "Zoho CRM",
  logo: "zoho_crm",
  does: "Finds the caller in Zoho CRM before talking, and saves them as a lead or contact.",
  group: "after-the-call",
  title: "Zoho CRM and AI phone calls: look up and save callers",
  description:
    "A phone agent that finds the caller in Zoho CRM, greets them by name, and saves new callers as leads without making doubles. Fields, permissions and limits.",
  heading: "Your phone agent, working from Zoho CRM",
  answer:
    "Connected to Zoho CRM, the agent does two jobs. It looks up the number to see whether you know this person, and it saves the caller as a lead or a contact with the details they gave. A person already in Zoho is updated instead of being added twice.",
  sections: [
    {
      id: "two-jobs",
      heading: "Two switches, two jobs",
      blocks: [
        {
          kind: "table",
          caption: "What each job does and when",
          head: ["Name on our screen", "When it runs", "What it does in Zoho"],
          rows: [
            ["Know who is calling", "Before the phone rings on calls we make, right after the greeting on calls you get", "Reads the name, lead status and description"],
            ["Save callers to Zoho or HubSpot", "During the call, once the agent knows the name and the need", "Adds a lead or contact, or updates the one it found"],
          ],
        },
        {
          kind: "p",
          text: "You can have the first without the second. A business that wants its CRM touched only by staff can let the agent read names and write nothing.",
        },
        {
          kind: "script",
          caption: "An example with both jobs on: a solar installer in Kurnool",
          lines: [
            { who: "Agent", says: "Hello, thank you for calling Surya Solar. I am the AI assistant." },
            { who: "Caller", says: "I had asked about a rooftop system." },
            { who: "Agent", says: "Yes, Mr Reddy, I have your enquiry. Has anything changed? Is it still for the house in Nandyal?" },
            { who: "Caller", says: "Now I want five kilowatts, not three." },
            { who: "Agent", says: "I have changed that to five. Our engineer will ring you with a price." },
          ],
        },
      ],
    },
    {
      id: "doubles",
      heading: "How doubles are avoided",
      blocks: [
        {
          kind: "p",
          text: "In one Zoho account the same mobile may be typed as 98765 43210, 09876543210 or +91 98765-43210. We search the Phone and Mobile fields for the common ways of writing a number before adding anybody.",
        },
        {
          kind: "table",
          caption: "What the agent does with the search result",
          head: ["Zoho has", "Greeting", "Saving"],
          rows: [
            ["Nobody with this number", "No name used", "A new record"],
            ["One person", "By name", "That record is updated"],
            ["Several records, same name", "By name", "The most recently changed one is updated"],
            ["Several records, different names", "No name used, since we cannot tell who is speaking", "The most recently changed one is updated"],
          ],
        },
        {
          kind: "p",
          text: "[Zoho requires](https://www.zoho.com/crm/developer/docs/api/v8/insert-records.html) a last name on every lead and contact, and any field your own company has made compulsory. If you made one compulsory, match a detail to it, or Zoho will refuse new records. If the caller never gave one, a new record is saved as Phone caller. That stand-in is not written over a real name that is already there.",
        },
      ],
    },
    {
      id: "set-up",
      heading: "From sign-in to first saved lead",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Sign in", body: "The owner presses Connect Zoho CRM under Integrations, signs in at Zoho and accepts. Use a Zoho login that will not be closed when an employee leaves." },
            { title: "Press Test", body: "It reads from Zoho and tells you if the connection works. Nothing is changed." },
            { title: "Choose leads or contacts", body: "In the saving job, pick where callers go. Most businesses choose a lead and let staff convert it." },
            { title: "Match the details", body: "Give each detail its Zoho field name, for example Last_Name, City or your own custom field. Up to thirty." },
            { title: "Allow your agents, then ring", body: "Call from a number that is not in Zoho, then call again from the same phone. You should see one record and not two." },
          ],
        },
        {
          kind: "p",
          text: "If your Integrations page says Not available yet beside Zoho CRM, it has not been switched on for you; write to us.",
        },
      ],
    },
    {
      id: "summary-note",
      heading: "Getting the call's summary on the record",
      blocks: [
        {
          kind: "p",
          text: "The save happens while the person is still talking, so the summary does not exist yet. To have it in Zoho, use a Follow-up that starts when a call ends and runs the same save. Pip, the helper in your dashboard, can write one for you to check. That one adds a note to the lead with the time, the direction and what was said in short. Without it, the summary stays on the call's page in WHYB Voice.",
        },
      ],
    },
    {
      id: "permission",
      heading: "What we ask Zoho for",
      blocks: [
        {
          kind: "list",
          items: [
            "Leads and Contacts: read, add and update.",
            "Notes: add.",
            "Search, to find a number.",
          ],
        },
        {
          kind: "p",
          text: "Deals, invoices, tasks, campaigns, emails and Zoho's other products are not in that list. We do not ask for permission to delete. We also do not copy your Zoho leads to call them: a list you want rung is a [campaign](/jobs/campaigns), which you start yourself.",
        },
        {
          kind: "p",
          text: "New leads that reach Zoho first, from your own web form for example, can be sent on to the agent for a call. That is a separate connection: Leads & hours, add a lead source, Website or app form, Zoho.",
        },
      ],
    },
    {
      id: "change-and-fail",
      heading: "Changing it for one campaign, and what to do when it stops",
      blocks: [
        {
          kind: "p",
          text: "A renewal campaign can write to contacts while your main line writes to leads. Set that on the campaign itself, and only that campaign is affected.",
        },
        {
          kind: "p",
          text: "Saving runs behind the conversation. If Zoho is busy we try again a little later and the caller notices nothing. If Zoho refuses our access, the save fails, the item goes to Needs attention, and Reconnect is the cure. A caller who hides their number is not looked up or saved, because there is no number to go by. The lead's details are still in WHYB Voice for you to copy.",
        },
        {
          kind: "note",
          title: "When you do not need it",
          text: "If nobody in your office opens Zoho daily, the connection only fills a room no one enters. The leads list in WHYB Voice, or a Google Sheet, may be enough.",
        },
      ],
    },
  ],
  sources: [
    { label: "Zoho CRM API, Insert records", href: "https://www.zoho.com/crm/developer/docs/api/v8/insert-records.html", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/integrations/hubspot", "/integrations/leadsquared", "/integrations/google-sheets", "/jobs/lead-call"],
  closing: "Let Zoho know who rang, without anybody typing it",
};
