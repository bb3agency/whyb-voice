import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "google-sheets",
  service: "Google Sheets",
  logo: "google_sheets",
  does: "Adds a row to your spreadsheet for every call or lead, with the full phone number.",
  group: "after-the-call",
  title: "Send AI phone call results to Google Sheets",
  description:
    "Every call or new lead becomes a row in your Google Sheet: time, phone number, name, result and summary. How to connect it, and which files we can open.",
  heading: "Each call becomes a row in your Google Sheet",
  answer:
    "Connect a Google account and pick a spreadsheet, or let us make a new one. After each call a row is added with the time, the full phone number, the name, the result and a short summary. We can open only the sheets you pick and the ones we make.",
  sections: [
    {
      id: "row",
      heading: "What is in a row",
      blocks: [
        {
          kind: "table",
          caption: "An example of two rows, showing some of the columns",
          head: ["Time (IST)", "What happened", "Phone", "Name", "Result", "Summary"],
          rows: [
            ["2026-12-21 18:42", "A finished call", "+919876543210", "Lakshmi", "Visit booked", "Wants a 2 BHK near the bypass road. Visiting Saturday with her husband."],
            ["2026-12-21 19:05", "A missed call", "+919812345678", "", "", ""],
          ],
        },
        {
          kind: "p",
          text: "Further columns hold the direction, length in seconds, mood, lead status, where the lead came from, and the reason when a call did not go through. The last few are ID numbers, useful if a developer wants to match rows later. A cell that does not apply is left empty.",
        },
        {
          kind: "p",
          text: "The phone number is always written in full, because a sheet you ring from is no use with half a number. So share the file only with people who should see your customers' numbers.",
        },
      ],
    },
    {
      id: "make-it",
      heading: "Five minutes to the first row",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Connect Google Sheets", body: "The owner presses this on Integrations and signs in to Google." },
            { title: "Add a destination", body: "Go down to Send results to, press Add destination and choose A Google Sheet." },
            { title: "New file or old", body: "Make a new one puts a file called Call results in your Drive, unless you type another name. Use one I have opens Google's own file picker, where you choose the file, and then the tab." },
            { title: "Choose what to send", body: "New leads are ticked to begin with. Tick finished calls too, and missed calls if you want to ring them back." },
            { title: "Every call, or some", body: "Leave it at Every call and lead, or choose Only what I choose and switch it on for certain campaigns and lines." },
          ],
        },
        {
          kind: "note",
          title: "Start with an empty tab",
          text: "The headings are written once, on the first row, when the tab is empty. If you point us at a tab that already has your own headings, the values will land under the wrong names. Add a new tab for us in the same file.",
        },
      ],
    },
    {
      id: "access",
      heading: "Your other files stay closed to us",
      blocks: [
        {
          kind: "p",
          text: "Google offers apps a permission that covers a whole Drive. We do not ask for it. The one we use is, [in Google's words about it](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), for files that a person opens or shares with the app, and files the app creates. Your accounts sheet, photos and letters are outside it.",
        },
        {
          kind: "p",
          text: "Within the sheet you picked, we add rows at the bottom of our tab. We do not sort, colour, edit or remove your rows, and a change you type into the sheet does not come back to WHYB Voice.",
        },
      ],
    },
    {
      id: "work-with-it",
      heading: "Ways to work with the sheet",
      blocks: [
        {
          kind: "list",
          items: [
            "Add your own columns to the right, such as Called back by or Amount quoted.",
            "Filter on What happened to see only missed calls each morning.",
            "Give one campaign its own file. On the campaign, under Integrations, choose to give it its own spreadsheet, and the festival offer stays apart from daily enquiries.",
            "Keep a second tab with formulas that count calls per day from the first.",
          ],
        },
        {
          kind: "p",
          text: "The details your agent collects, such as budget or course, are described in the summary but do not get columns of their own here. If you need them as columns, export the leads list as a CSV file from WHYB Voice, or connect a CRM such as [Zoho](/integrations/zoho-crm).",
        },
      ],
    },
    {
      id: "lookup",
      heading: "The sheet can also tell the agent who is calling",
      blocks: [
        {
          kind: "p",
          text: "Many shops already have a customer list in a spreadsheet. Under Used on calls choose Know who is calling, select that sheet, say which column has the phone number and which columns the agent may read. When a known number rings, the agent can use the name and, say, the last service date.",
        },
        {
          kind: "script",
          caption: "An example for a two wheeler service shop",
          lines: [
            { who: "Agent", says: "Good morning, is that Venkatesh? This is the AI assistant at Sai Motors." },
            { who: "Caller", says: "Yes. My bike is making a noise." },
            { who: "Agent", says: "I see your last service was in August. Is the noise from the engine or the brakes?" },
          ],
        },
        {
          kind: "p",
          text: "It looks only for the number on that call, in the first 5,000 rows. Columns you did not name are not given to the agent. For a longer list, a CRM is the better home.",
        },
      ],
    },
    {
      id: "gaps",
      heading: "If rows stop coming",
      blocks: [
        {
          kind: "p",
          text: "A row that fails is tried three times in a few minutes. After that it waits in the delivery log with the reason and a Send again button, so a gap can be filled. The usual causes are ordinary: somebody deleted the file, renamed the tab, or removed our access in Google. Reconnect, or pick the file again, and carry on.",
        },
        {
          kind: "p",
          text: "Recordings and full transcripts are never put in the sheet. You hear them in WHYB Voice, where you control who has a login. And a sheet is a list, not a system: once three or more people are ringing from it and stepping on each other, move to a CRM.",
        },
      ],
    },
  ],
  sources: [
    { label: "Google for Developers, Choose Google Drive API scopes", href: "https://developers.google.com/workspace/drive/api/guides/api-specific-auth", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/integrations/zoho-crm", "/integrations/indiamart", "/jobs/campaigns"],
  closing: "Open one sheet and see the whole day's calls",
};
