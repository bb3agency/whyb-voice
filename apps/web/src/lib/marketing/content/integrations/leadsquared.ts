import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "leadsquared",
  service: "LeadSquared",
  logo: null,
  does: "Calls new LeadSquared leads, and writes what the call came to back into the lead.",
  group: "leads-in",
  title: "LeadSquared AI calling: call leads, save the result",
  description:
    "Connect LeadSquared both ways: a webhook sends each new lead to your phone agent, and the call result goes back into a LeadSquared field. Steps and limits.",
  heading: "New LeadSquared lead, a phone call, and the result back in LeadSquared",
  answer:
    "There are two connections and you can use either one alone. A LeadSquared webhook sends each new lead to your phone agent, who calls. Separately, your LeadSquared keys let us write new callers and call results into LeadSquared, in the fields that you choose.",
  sections: [
    {
      id: "two-ways",
      heading: "Two connections, set up in two places",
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
          text: "Most sales teams want both. If all your enquiries already collect in LeadSquared, from portals, ads and walk-ins, connect it once and you need no other lead source here.",
        },
      ],
    },
    {
      id: "in",
      heading: "Send new leads to the agent",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Make the address", body: "Add a lead source, choose Portal or CRM, pick LeadSquared and copy the address. You will not see it a second time." },
            { title: "Open webhooks in LeadSquared", body: "You need to be an admin there. Go to My Profile, Settings, API and Webhooks, Webhooks, and create one." },
            { title: "Fill it in", body: "Type is Webhook, event is Lead Creation, content type is application/json, and the webhook URL is our address." },
            { title: "Tick Notify on failure", body: "LeadSquared says it tries a failed post three times, and disables a webhook after ten failures in a row. With this ticked your admins hear about it." },
            { title: "Create one test lead", body: "Use your own mobile number. The lead should appear in Recent deliveries here." },
          ],
        },
        {
          kind: "p",
          text: "We read the Phone field, or Mobile if Phone is empty, with first name, last name and email. LeadSquared's ID for the lead stops a repeat post from causing a second call. If the lead carries the DoNotCall mark, we save it and do not ring.",
        },
        {
          kind: "note",
          title: "Be careful with imports",
          text: "A webhook on lead creation may also fire when somebody loads an old list into LeadSquared. Switch this source off in WHYB Voice before a bulk import, then switch it on again. Calls are for people who asked to hear from you, or who are already your customers.",
        },
      ],
    },
    {
      id: "out",
      heading: "Write call results into LeadSquared",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Find your keys", body: "In LeadSquared: My Profile, Settings, API and Webhooks, API Access Keys. The API host is on the same page. LeadSquared shows the secret key only once, so copy it then." },
            { title: "Add the destination", body: "Under Integrations, find Send results to, add a destination and choose LeadSquared. Paste the host and both keys. We check them with LeadSquared before saving, and never show them again." },
            { title: "Name a field for the call result", body: "Make a field in LeadSquared first, for example mx_Call_Outcome, and type its name. Leave this empty if you only want new leads sent." },
            { title: "Send more if you like", body: "Map any other detail the agent collects, such as budget or course, to another LeadSquared field." },
          ],
        },
        {
          kind: "p",
          text: "Leads are matched by phone number, so a caller who is already in LeadSquared should be updated, not added again. LeadSquared does not publish exactly how it stores numbers for that match. Make two test calls from the same phone and look for a duplicate before you depend on it.",
        },
      ],
    },
    {
      id: "example",
      heading: "What your counsellor sees, by way of example",
      blocks: [
        {
          kind: "p",
          text: "Say a college in Tirupati gets a lead for B.Com at 11 am. The agent calls, learns that the student wants a hostel room and will visit with a parent on Friday, and the call ends. In LeadSquared the counsellor opens the same lead and finds the result, Visit planned, and the hostel answer in the fields the college mapped. The counsellor does not need to open WHYB Voice at all, unless they want to hear the recording.",
        },
        {
          kind: "p",
          text: "Only fields travel. The recording and the full written conversation stay with us, on the call's page.",
        },
      ],
    },
    {
      id: "campaigns",
      heading: "Limit it to some calls, or some fields",
      blocks: [
        {
          kind: "p",
          text: "When you add LeadSquared as a destination you choose Every call and lead, or Only what I choose. A campaign for old students can stay out of LeadSquared while admission calls go in. On the way in, the one Follow-up called Call new leads picks the agent, the wait and the number of tries for every source you have.",
        },
      ],
    },
    {
      id: "fail",
      heading: "When keys change or a post fails",
      blocks: [
        {
          kind: "list",
          items: [
            "Someone resets the keys in LeadSquared: writing stops, the delivery log says the keys were refused, and Needs attention points you to it. Add the destination again with the new keys.",
            "LeadSquared is slow or down: the write is tried again by itself.",
            "The caller hid their number: there is nothing to match on, so nothing is written for that call.",
            "You remove the destination: we delete the keys. What was already written stays in LeadSquared.",
          ],
        },
        {
          kind: "p",
          text: "LeadSquared [says](https://apidocs.leadsquared.com/update-a-lead/) that automations based on a lead update do not run by default when its update API makes the change. We save through its lead capture API, a different door, and have not confirmed what your automations do there. If you plan one that waits for the call result, try it with one lead first. We do not read your other leads, change owners or stages, log activities or delete anything there.",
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
  updated: "2026-12-23",
  related: ["/integrations/property-portals", "/integrations/zoho-crm", "/jobs/lead-call"],
  closing: "Keep LeadSquared, and give it an agent that rings",
};
