import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "leadsquared",
  service: "LeadSquared",
  logo: null,
  does: "Calls new leads and writes the result back.",
  group: "leads-in",
  title: "LeadSquared AI calling: call leads, save the result",
  description:
    "Connect LeadSquared both ways: a webhook sends each new lead to your phone agent, and the call result goes back into a LeadSquared field. Steps and limits.",
  heading: "AI calling for LeadSquared",
  answer:
    "A webhook sends each new lead to your agent, who calls. Your LeadSquared keys let us write results back, in the fields you choose. You can use either one alone.",
  sections: [
    {
      id: "two-ways",
      heading: "The two connections",
      blocks: [
        {
          kind: "table",
          caption: "The two directions side by side",
          head: ["What we compare", "LeadSquared to the agent", "The agent to LeadSquared"],
          rows: [
            ["Where you set it", "Lead sources & hours, Add source", "Integrations, Send results to"],
            ["What LeadSquared needs", "A webhook on lead creation", "Your access key, secret key and API host"],
            ["What moves", "Phone, name, email, lead ID, do-not-call mark", "Phone, name, and the call details you pick"],
            ["When", "When a lead is created in LeadSquared", "After a lead or a call is finished here"],
          ],
        },
        {
          kind: "p",
          text: "The recording and the full transcript stay in WHYB Voice, on the call's page.",
        },
      ],
    },
    {
      id: "in",
      heading: "Send new leads to your agent",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Make the address", body: "Add a lead source, choose Portal or CRM, pick LeadSquared and copy the address. It is shown only once." },
            { title: "Open webhooks in LeadSquared", body: "You need to be an admin there. Go to My Profile, Settings, API and Webhooks, Webhooks, and create one." },
            { title: "Fill it in", body: "Type is Webhook, event is Lead Creation, content type is application/json. The webhook URL is our address." },
            { title: "Tick Notify on failure", body: "LeadSquared says it disables a webhook after ten failures in a row. With this ticked, your admins are told." },
            { title: "Create one test lead", body: "Use your own mobile number. The lead should appear in Recent deliveries here." },
          ],
        },
        {
          kind: "p",
          text: "We read the Phone field, or Mobile if Phone is empty, with first name, last name and email. A lead posted twice is called once. A lead with the DoNotCall mark is saved and not called.",
        },
        {
          kind: "note",
          title: "Before a bulk import",
          text: "Loading an old list into LeadSquared may also fire the webhook. Switch this source off in WHYB Voice first, then on again. Call only people who asked to hear from you, or who are already your customers.",
        },
      ],
    },
    {
      id: "out",
      heading: "Send call results to LeadSquared",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Find your keys", body: "In LeadSquared: My Profile, Settings, API and Webhooks, API Access Keys. The API host is on the same page. The secret key is shown only once, so copy it then." },
            { title: "Add the destination", body: "Under Integrations, find Send results to, add a destination and choose LeadSquared. Paste the host and both keys." },
            { title: "Name a field for the call result", body: "Make a field in LeadSquared first, for example mx_Call_Outcome, and type its name. Leave this empty if you only want new leads sent. You can map other details, such as budget, to more fields." },
          ],
        },
        {
          kind: "p",
          text: "Leads are matched by phone number, so a caller already in LeadSquared should be updated. LeadSquared does not publish how it stores numbers for that match. Make two test calls from the same phone and look for a duplicate first.",
        },
      ],
    },
    {
      id: "campaigns",
      heading: "Change it for one campaign",
      blocks: [
        {
          kind: "p",
          text: "When you add LeadSquared as a destination, choose Every call and lead, or Only what I choose. A campaign for old students can stay out while admission calls go in.",
        },
      ],
    },
    {
      id: "fail",
      heading: "If it stops working",
      blocks: [
        {
          kind: "list",
          items: [
            "Someone reset the keys in LeadSquared: writing stops, and Needs attention points you to it. Add the destination again with the new keys.",
            "LeadSquared is slow or down: the write is tried again by itself.",
            "The caller hid their number: nothing is written for that call.",
            "You remove the destination: we delete the keys. What was already written stays in LeadSquared.",
          ],
        },
        {
          kind: "p",
          text: "LeadSquared [says](https://apidocs.leadsquared.com/update-a-lead/) that automations based on a lead update do not run by default when its update API makes the change. We save through its lead capture API and have not confirmed what your automations do there. Try yours with one lead first.",
        },
        {
          kind: "p",
          text: "We do not read your other leads, change owners or stages, log activities or delete anything there.",
        },
      ],
    },
  ],
  sources: [
    { label: "LeadSquared Help, How can I use webhooks in LeadSquared", href: "https://help.leadsquared.com/how-can-i-use-webhooks-in-leadsquared/", read: "2026-12-23" },
    { label: "LeadSquared Help, How do I obtain API access keys", href: "https://help.leadsquared.com/how-do-i-obtain-api-access-keys-in-leadsquared/", read: "2026-12-23" },
    { label: "LeadSquared API docs, Update a lead", href: "https://apidocs.leadsquared.com/update-a-lead/", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/integrations/property-portals", "/integrations/zoho-crm", "/jobs/lead-call"],
  closing: "Connect LeadSquared",
};
