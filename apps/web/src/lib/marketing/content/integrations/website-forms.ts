import { API_ORIGIN } from "@/lib/developers/operations";

import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "website-forms",
  service: "Website forms",
  logo: null,
  does: "Calls people who fill in the form on your site.",
  group: "leads-in",
  title: "Call people who fill in your website form",
  description:
    "Connect your site's enquiry form to a phone agent: the address, the secret header, a sample request your web person can copy, and when a reply is not called.",
  heading: "Call your website form leads",
  answer:
    "When someone submits the form, your server sends us the details and the agent calls them. Your web person adds one web request. No plugin is needed.",
  sections: [
    {
      id: "developer",
      heading: "For your web person",
      blocks: [
        {
          kind: "p",
          text: "After the form is submitted, your code makes one HTTPS POST with a JSON body.",
        },
        {
          kind: "table",
          caption: "What goes in the request",
          head: ["Part", "Value"],
          rows: [
            ["Address", `\`${API_ORIGIN}/hooks/v1/ingest/\` followed by your source's own ID`],
            ["Header", "`X-Ingest-Secret`, with the secret we show you once"],
            ["Body", "`{\"full_name\": \"Ravi Kumar\", \"phone_number\": \"9876543210\", \"may_call\": \"yes\"}`"],
            ["Answer", "202, with the lead's ID and whether a call was started"],
          ],
        },
        {
          kind: "list",
          items: [
            "Send it from your server and never from the page itself. Anybody can read a secret that sits in a web page.",
            "The body must be a JSON object. An ordinary form post is refused.",
            "A ten digit Indian mobile number is fine as typed. We add +91. A number we cannot read is refused.",
            "Sending the same reply twice does not call the person twice.",
          ],
        },
        {
          kind: "p",
          text: "If your site builder cannot add a header, use an automation tool that can. The [developer page](/developers) has the full API.",
        },
      ],
    },
    {
      id: "owner",
      heading: "How to set it up",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Add the source", body: "On Sources and hours, press Add source and pick Website or app form. Then say where it comes from: a website form, Zoho, Google Sheets or something else." },
            { title: "Match the names", body: "Open Your form's field names and type what your form calls the phone, the name and the consent box. Left blank, we expect ours." },
            { title: "Hand over the secret", body: "Give the secret and the address to your web person in a safe way. If you lose the secret, make a new one from the source's menu." },
            { title: "Try a pretend lead", body: "Send test lead shows whether such a person would be called. It calls nobody and saves nothing." },
          ],
        },
        {
          kind: "note",
          title: "Only the fields you name are kept",
          text: "If your form also collects a date of birth and you have not matched it to anything, we drop it.",
        },
      ],
    },
    {
      id: "permission",
      heading: "Who gets a call",
      blocks: [
        {
          kind: "p",
          text: "Add a box next to the Submit button that says you may call about the enquiry, and name it in the consent setting. Ticked means call. Not ticked means save only. The answer must be a clear yes, such as yes, true, 1 or on.",
        },
        {
          kind: "p",
          text: "If you leave the consent setting empty, we take it that your own site has dealt with permission, and the lead is called. Make sure the words near your button say a call will come. Before any live calling, we verify your business and ask you to accept that you will make no cold calls. Do not use this address to load a bought list or an old register.",
        },
      ],
    },
    {
      id: "timing",
      heading: "How soon it calls",
      blocks: [
        {
          kind: "p",
          text: "With no waiting time set, the call is placed as soon as the form reaches us, if your lines are free and it is inside your calling hours. For forms after hours, choose the next opening, a few hours after it, the following day, or hold it for a person to release.",
        },
        {
          kind: "p",
          text: "Ask your web person to send the time the form was filled in, with its time zone. We will tell them the field name. A reply over thirty minutes old is then saved without a call.",
        },
      ],
    },
    {
      id: "forms",
      heading: "More than one form",
      blocks: [
        {
          kind: "p",
          text: "Make a source for each form, with its own secret, field names and on and off switch. The Follow-up called Call new leads sets the agent and the number of tries for all of them.",
        },
        {
          kind: "p",
          text: "A form about one offer can be linked to one campaign instead. Open the campaign, then People, and press Link a form. You get one address to paste in WordPress, Typeform, Tally or your own form, with no header to set, or you pick a Google Form by the sheet it saves to. That campaign alone calls whoever fills it in.",
        },
      ],
    },
    {
      id: "problems",
      heading: "If it stops working",
      blocks: [
        {
          kind: "table",
          caption: "Common problems and where to look",
          head: ["What happened", "What it means", "What to do"],
          rows: [
            ["Nothing in Recent deliveries", "The request never reached us", "Ask your web person to check the address"],
            ["Turned away", "Wrong secret, or the source is off", "Paste the current secret, switch the source on"],
            ["Saved, not called", "No consent, too old, on do-not-call, or Call new leads is off", "The reason is written on the lead"],
          ],
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/developers", "/jobs/lead-call", "/integrations/your-own-api", "/integrations/meta-lead-ads"],
  closing: "Connect your website form",
};
