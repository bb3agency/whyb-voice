import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "indiamart",
  service: "IndiaMART",
  logo: null,
  does: "Calls the buyer about the product they asked for.",
  group: "leads-in",
  title: "Call IndiaMART leads automatically",
  description:
    "Send IndiaMART enquiries to a phone agent that calls the buyer about the product they asked for. Set-up steps, which leads are called, and which are only saved.",
  heading: "Call IndiaMART leads automatically",
  answer:
    "Each enquiry sent to you lands in your leads list, and your agent calls the buyer about the product they named. Leads you bought are saved and never called by the agent.",
  sections: [
    {
      id: "one-enquiry",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "An example of how such a call can go (in Telugu, shown here in English)",
          lines: [
            { who: "Agent", says: "Hello, am I speaking with Suresh? I am the AI assistant for Sri Lakshmi Packaging. You asked on IndiaMART about brown packing tape." },
            { who: "Buyer", says: "Yes. What is the rate?" },
            { who: "Agent", says: "It depends on the quantity. How many rolls do you need, and is it a one time order?" },
            { who: "Buyer", says: "Around five hundred rolls, every month." },
          ],
        },
        {
          kind: "p",
          text: "The agent can only quote what you have written into its knowledge. If your rates change with quantity, let it collect the details and give the price yourself.",
        },
      ],
    },
    {
      id: "connect",
      heading: "How to set it up",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Get your address", body: "Open Lead sources & hours and press Add source. Choose Portal or CRM, then IndiaMART, and press Add lead source. Copy the address, which is shown only once." },
            { title: "Open the Push API in IndiaMART", body: "Sign in to the seller site, open Lead Manager, then the three dots menu, and choose Push API under Import/Export Leads." },
            { title: "Paste the address", body: "If we are not in the list of CRMs, choose Other, type a name and paste the address as the webhook URL. IndiaMART sends an OTP to your main mobile number to confirm." },
            { title: "Test it", body: "Press Test in IndiaMART. Then look at Recent deliveries on our screen: the test is marked as accepted, or shows the reason it was not." },
          ],
        },
        {
          kind: "p",
          text: "[IndiaMART's help page](https://help.indiamart.com/knowledge-base/integration-of-indiamarts-lead-manager-crm-push-api-with-third-party-crms-real-time-push-of-leads) says the Push API is for paid sellers with an active base subscription, and that its technical team does not help with the set-up. On our side, live calls start after your identity check is done and you have agreed not to make cold calls.",
        },
      ],
    },
    {
      id: "which-leads",
      heading: "Who gets a call",
      blocks: [
        {
          kind: "p",
          text: "IndiaMART marks each lead with a type, and we go by that mark.",
        },
        {
          kind: "table",
          caption: "What happens to each type of IndiaMART lead",
          head: ["IndiaMART calls it", "What it means", "What we do"],
          rows: [
            ["Direct enquiry (W)", "The buyer sent an enquiry to you", "Saved and called"],
            ["PNS call (P)", "The buyer called your IndiaMART number", "Saved and called"],
            ["WhatsApp enquiry (WA)", "The buyer wrote on WhatsApp", "Saved and called"],
            ["Buy-lead (B)", "You bought this lead", "Saved only"],
            ["Catalog view (BIZ)", "Somebody looked at your catalogue", "Saved only"],
          ],
        },
        {
          kind: "p",
          text: "An enquiry older than seven days is also saved without a call. Buyers on your [do-not-call list](/legal/acceptable-use#dnd) are not called. If the same enquiry is sent twice, the buyer gets one call.",
        },
      ],
    },
    {
      id: "fields",
      heading: "What we read",
      blocks: [
        {
          kind: "list",
          items: [
            "The buyer's mobile number, name, email, city and company.",
            "The product name and the message they typed.",
            "The enquiry's own number, type and time, to spot repeats and old leads.",
          ],
        },
        {
          kind: "p",
          text: "We drop stand-in names such as IndiaMART Buyer. Nothing goes back to IndiaMART: we do not reply to enquiries there, change your catalogue, buy leads or mark a lead as contacted.",
        },
      ],
    },
    {
      id: "control",
      heading: "Choose the agent and hours",
      blocks: [
        {
          kind: "p",
          text: "The Follow-up called Call new leads sets the agent, how long to wait and whether to try again. Lead sources & hours holds your calling days, holidays and hours, inside 9 am to 9 pm. For an enquiry at midnight, pick one: call when you open, three hours after you open, the next day, or hold it until you say so.",
        },
      ],
    },
    {
      id: "trouble",
      heading: "If it stops working",
      blocks: [
        {
          kind: "list",
          items: [
            "You changed the address: the old one can keep working for up to a day. After that IndiaMART's pushes are refused.",
            "The push keeps failing: IndiaMART says it retries, and that it switches the Push API off after more than 48 hours of failures. Turn it on again in Lead Manager.",
            "Leads arrive and nobody is called: check that Call new leads is on and that you have call balance.",
          ],
        },
        {
          kind: "p",
          text: "A call on {{voice}} costs {{price}}, and an unanswered try is free. Work out a month on the [pricing page](/pricing).",
        },
      ],
    },
  ],
  sources: [
    {
      label: "IndiaMART Help, Lead Manager CRM Push API with third party CRMs",
      href: "https://help.indiamart.com/knowledge-base/integration-of-indiamarts-lead-manager-crm-push-api-with-third-party-crms-real-time-push-of-leads",
      read: "2026-12-23",
    },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/jobs/lead-call", "/integrations/website-forms", "/integrations/google-sheets"],
  closing: "Connect IndiaMART",
};
