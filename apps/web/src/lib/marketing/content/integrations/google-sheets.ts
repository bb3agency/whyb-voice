import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "google-sheets",
  service: "Google Sheets",
  logo: "google_sheets",
  does: "Adds a row to your sheet for each call or lead.",
  group: "after-the-call",
  title: "Send AI phone call results to Google Sheets",
  description:
    "Every call or new lead becomes a row in your Google Sheet: time, phone number, name, result and summary. How to connect it, and which files we can open.",
  heading: "Call results in Google Sheets",
  answer:
    "Each call adds a row with the time, full phone number, name, result and a short summary. We can open only the sheets you pick and the ones we make.",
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
          text: "Other columns hold details such as the direction, length and lead status. What your agent collects, such as budget or course, is described in the summary. For separate columns, export the leads list as a CSV file or connect a CRM such as [Zoho](/integrations/zoho-crm).",
        },
        {
          kind: "p",
          text: "The phone number is written in full. Share the file only with people who should see your customers' numbers.",
        },
      ],
    },
    {
      id: "make-it",
      heading: "How to set it up",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Connect Google Sheets", body: "The owner presses this on Integrations and signs in to Google." },
            { title: "Add a destination", body: "Go to Send results to, press Add destination and choose A Google Sheet." },
            { title: "Choose the file", body: "Make a new one puts a file called Call results in your Drive, unless you type another name. Use one I have opens Google's file picker, where you choose the file, and then the tab." },
            { title: "Choose what to send", body: "New leads are ticked to begin with. You can tick finished calls and missed calls too." },
            { title: "Every call, or some", body: "Leave it at Every call and lead, or choose Only what I choose and switch it on for certain campaigns and lines." },
          ],
        },
        {
          kind: "note",
          title: "Start with an empty tab",
          text: "We write the headings once, on the first row of an empty tab. In a tab that already has your own headings, our values land under the wrong names.",
        },
      ],
    },
    {
      id: "access",
      heading: "What we can open",
      blocks: [
        {
          kind: "p",
          text: "Google offers apps a permission for your whole Drive. We do not ask for it. Ours covers [files that you open or share with the app, and files the app creates](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).",
        },
        {
          kind: "p",
          text: "In your sheet we add rows at the bottom of our tab. We do not sort, colour, edit or remove your rows. A change you type there does not come back to WHYB Voice.",
        },
      ],
    },
    {
      id: "lookup",
      heading: "Know who is calling",
      blocks: [
        {
          kind: "p",
          text: "If your customer list is in a sheet, the agent can use it. Under Used on calls choose Know who is calling and select the sheet. Then say which column has the phone number and which columns the agent may read.",
        },
        {
          kind: "p",
          text: "It looks only for the number on that call, in the first 5,000 rows. Columns you did not name are not given to the agent.",
        },
      ],
    },
    {
      id: "gaps",
      heading: "If it stops working",
      blocks: [
        {
          kind: "p",
          text: "A row that fails is tried three times in a few minutes. After that it waits in the delivery log with the reason and a Send again button. Usually someone deleted the file, renamed the tab or removed our access in Google. Reconnect, or pick the file again.",
        },
        {
          kind: "p",
          text: "Recordings and full transcripts are never put in the sheet. You find them in WHYB Voice, where you control who has a login.",
        },
      ],
    },
  ],
  sources: [
    { label: "Google for Developers, Choose Google Drive API scopes", href: "https://developers.google.com/workspace/drive/api/guides/api-specific-auth", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/integrations/zoho-crm", "/integrations/indiamart", "/jobs/campaigns"],
  closing: "Connect Google Sheets",
};
