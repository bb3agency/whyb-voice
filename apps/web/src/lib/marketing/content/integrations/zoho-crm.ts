import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "zoho-crm",
  service: "Zoho CRM",
  logo: "zoho_crm",
  does: "Finds the caller in Zoho and saves them as a lead or contact.",
  group: "after-the-call",
  title: "Zoho CRM and AI phone calls: look up and save callers",
  description:
    "A phone agent that finds the caller in Zoho CRM, greets them by name, and saves new callers as leads without making doubles. Fields, permissions and limits.",
  heading: "Connect your agent to Zoho CRM",
  answer:
    "The agent looks up the caller's number in Zoho CRM, then saves them as a lead or contact with the details they gave. A person already there is updated.",
  sections: [
    {
      id: "two-jobs",
      heading: "What it does in Zoho",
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
          text: "You can switch on the first and leave the second off. The agent then reads names and writes nothing.",
        },
      ],
    },
    {
      id: "doubles",
      heading: "Callers already in Zoho",
      blocks: [
        {
          kind: "p",
          text: "We search the Phone and Mobile fields for the common ways of writing a number before adding anybody.",
        },
        {
          kind: "table",
          caption: "What the agent does with the search result",
          head: ["Zoho has", "Greeting", "Saving"],
          rows: [
            ["Nobody with this number", "No name used", "A new record"],
            ["One person", "By name", "That record is updated"],
            ["Several records", "By name, if they all have the same one", "The most recently changed one is updated"],
          ],
        },
        {
          kind: "p",
          text: "[Zoho requires](https://www.zoho.com/crm/developer/docs/api/v8/insert-records.html) a last name on every lead and contact, and any field your company made compulsory. Match a detail to each compulsory field, or Zoho will refuse new records. A new caller who gave no name is saved as Phone caller. That stand-in is not written over a real name.",
        },
      ],
    },
    {
      id: "set-up",
      heading: "How to set it up",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Sign in", body: "The owner presses Connect Zoho CRM under Integrations, signs in at Zoho and accepts. Use a Zoho login that will not be closed when an employee leaves." },
            { title: "Press Test", body: "It reads from Zoho and tells you if the connection works. Nothing is changed." },
            { title: "Choose leads or contacts", body: "In the saving job, pick where callers go." },
            { title: "Match the details", body: "Give each detail its Zoho field name, for example Last_Name, City or your own custom field. Up to thirty." },
            { title: "Choose your agents, then test", body: "Call twice from a number that is not in Zoho. You should see one record." },
          ],
        },
        {
          kind: "p",
          text: "If your Integrations page says Not available yet beside Zoho CRM, write to us to switch it on.",
        },
      ],
    },
    {
      id: "summary-note",
      heading: "Add the call summary",
      blocks: [
        {
          kind: "p",
          text: "The save happens during the call, before the summary is written. To have the summary in Zoho, use a Follow-up that starts when a call ends and runs the same save. It adds a note to the lead with the time, the direction and what was said in short. Pip can write one for you to check.",
        },
      ],
    },
    {
      id: "permission",
      heading: "What it reads and saves",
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
          text: "We do not ask for permission to delete, or for deals, invoices, tasks, campaigns, emails or Zoho's other products. We do not copy your Zoho leads to call them. To call a list, start a [campaign](/jobs/campaigns).",
        },
        {
          kind: "p",
          text: "New leads that reach Zoho first can be sent on to the agent for a call. That is a separate connection: Lead sources & hours, Add source, Website or app form, Zoho.",
        },
      ],
    },
    {
      id: "per-campaign",
      heading: "Change it for one campaign",
      blocks: [
        {
          kind: "p",
          text: "A renewal campaign can write to contacts while your main line writes to leads. Set that on the campaign, and only that campaign is affected.",
        },
      ],
    },
    {
      id: "change-and-fail",
      heading: "If it stops working",
      blocks: [
        {
          kind: "p",
          text: "If Zoho is busy we try again a little later, and the call goes on. If Zoho refuses our access, the save fails and you see it under Needs attention. Press Reconnect. The lead's details are still in WHYB Voice for you to copy. A caller who hides their number is not looked up or saved in Zoho.",
        },
      ],
    },
  ],
  sources: [
    { label: "Zoho CRM API, Insert records", href: "https://www.zoho.com/crm/developer/docs/api/v8/insert-records.html", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/integrations/hubspot", "/integrations/leadsquared", "/integrations/google-sheets", "/jobs/lead-call"],
  closing: "Connect Zoho CRM",
};
