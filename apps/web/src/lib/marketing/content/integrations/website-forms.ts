import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "website-forms",
  service: "Website forms",
  logo: null,
  does: "Calls the person who just filled in the enquiry form on your site or app.",
  group: "leads-in",
  title: "Call people who fill in your website form",
  description:
    "Connect your site's enquiry form to a phone agent: the address, the secret header, a sample request your web person can copy, and when a reply is not called.",
  heading: "Your website form can start a phone call",
  answer:
    "When somebody submits the form on your site, your server passes the details to us and the agent calls them. It takes your web person a short piece of work: one web request with a secret in its header. No plugin is needed, and the form can stay exactly as it looks.",
  sections: [
    {
      id: "developer",
      heading: "The request, ready for your web person",
      blocks: [
        {
          kind: "p",
          text: "Send this page to whoever looks after your site. After the form is submitted, their code makes one HTTPS POST with a JSON body.",
        },
        {
          kind: "table",
          caption: "What goes in the request",
          head: ["Part", "Value"],
          rows: [
            ["Address", "`https://api.whybvoice.com/hooks/v1/ingest/` followed by your source's own ID"],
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
            "A ten digit Indian mobile number is fine as typed. We add +91. A number we cannot make sense of is refused, so check it on the form.",
            "Sending the same reply twice does not call the person twice.",
          ],
        },
        {
          kind: "p",
          text: "If your site builder cannot add a header, use an automation tool that can, and let the form feed that tool. The [developer page](/developers) has more for people who want the full API.",
        },
      ],
    },
    {
      id: "owner",
      heading: "Your part, in the dashboard",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Add the source", body: "On Lead sources & hours, press Add source and pick Website or app form. Then say where it comes from: a website form, Zoho, Google Sheets or something else." },
            { title: "Match the names", body: "Open Your form's field names and type what your form calls the phone, the name and the consent box. Left blank, we expect ours." },
            { title: "Hand over the secret", body: "Copy the secret and the address and give them to your web person in a safe way. If you lose the secret, make a new one from the source's menu." },
            { title: "Try a pretend lead", body: "Send test lead shows whether such a person would be called. It rings nobody and saves nothing." },
          ],
        },
        {
          kind: "note",
          title: "Only the fields you name are kept",
          text: "If your form also collects a date of birth or an address and you have not matched it to anything, we drop it. Ask for less and match what the agent will use.",
        },
      ],
    },
    {
      id: "permission",
      heading: "Put a clear question on the form",
      blocks: [
        {
          kind: "p",
          text: "We suggest a box next to the Submit button that says you may call the person about their enquiry. Name that box in the consent setting and it becomes a rule: ticked means call, not ticked means save only. The value must arrive as yes, true, 1 or on. We keep a record of the yes and the no.",
        },
        {
          kind: "p",
          text: "If you leave the consent setting empty, we take it that your own site has dealt with permission, and the lead is called. Before any live calling, we also verify your business and ask you to accept that you will make no cold calls. The empty setting is your choice, so be sure the words near your button say a call will come. Do not use this address to load a bought list or an old register.",
        },
      ],
    },
    {
      id: "timing",
      heading: "How soon the phone rings",
      blocks: [
        {
          kind: "p",
          text: "With no waiting time set, the call is placed as soon as the form reaches us, if your lines are free and it is inside your calling hours. You can also set a short wait, so it does not feel as if somebody was watching. After hours you decide: next opening, a few hours after it, the following day, or keep it for a person to release.",
        },
        {
          kind: "p",
          text: "Ask your web person to send the time the form was filled in, with its time zone. We will tell them what to call that field. Suppose your site was down and sends twenty old replies at once. With that time in the request, anything over thirty minutes old is saved without a call, so nobody is rung about a form they have forgotten.",
        },
        {
          kind: "script",
          caption: "Example: a modular kitchen maker in Nellore",
          lines: [
            { who: "Agent", says: "Hello Ravi, I am the AI assistant for Annapurna Kitchens. You asked us for a quote on our website a moment ago." },
            { who: "Ravi", says: "That was fast. Yes, for a new flat." },
            { who: "Agent", says: "Is the flat ready for measuring, or still being built?" },
            { who: "Ravi", says: "Ready. We got the keys last week." },
            { who: "Agent", says: "Then our designer can come and measure. Which day is easier, Thursday or Saturday?" },
          ],
        },
      ],
    },
    {
      id: "forms",
      heading: "More than one form, more than one agent",
      blocks: [
        {
          kind: "p",
          text: "Make a source for each form, such as Contact us and Book a demo. Each has its own secret, its own field names and its own on and off switch, so stopping one leaves the rest alone. The Follow-up called Call new leads chooses the agent and the number of tries.",
        },
      ],
    },
    {
      id: "problems",
      heading: "What you see when it goes wrong",
      blocks: [
        {
          kind: "table",
          caption: "Common problems and where to look",
          head: ["What happened", "What it means", "What to do"],
          rows: [
            ["Nothing in Recent deliveries", "The request never reached us", "Ask your web person to check the address"],
            ["Turned away", "Wrong secret, or the source is off", "Paste the current secret, switch the source on"],
            ["Saved, not called", "No consent, too old, on do-not-call, or Call new leads is off", "The reason is written on the lead"],
            ["No agent is set to call leads from this source", "The lead is saved and nobody rings", "Pick one in Call new leads"],
          ],
        },
        {
          kind: "p",
          text: "We never write back to your website, read its database or change the form. And think about whether you need a call at all: if the form is for a brochure or a job application, an email reply suits it more than a phone call.",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/developers", "/jobs/lead-call", "/integrations/your-own-api", "/integrations/meta-lead-ads"],
  closing: "Send your web person the request, and let the form do the asking",
};
