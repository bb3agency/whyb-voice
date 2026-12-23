import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "indiamart",
  service: "IndiaMART",
  logo: null,
  does: "Calls the buyer back when an IndiaMART enquiry arrives, about the product they asked for.",
  group: "leads-in",
  title: "Call IndiaMART leads automatically",
  description:
    "Send IndiaMART enquiries to a phone agent that calls the buyer about the product they asked for. Set-up steps, which leads are called, and which are only saved.",
  heading: "Call IndiaMART buyers while they still remember asking",
  answer:
    "Paste one address into IndiaMART's Push API screen. From then on each enquiry sent to you lands in your leads list, and your phone agent calls the buyer about the product they named. Leads you bought are saved for you but never called by the agent.",
  sections: [
    {
      id: "one-enquiry",
      heading: "One enquiry, from click to call",
      blocks: [
        {
          kind: "p",
          text: "A buyer in Vijayawada asks three sellers for a price on packing tape. Whoever speaks to them first gets to explain the quality, the quantity and the delivery. The other two are answering a buyer who already has a number in mind. That is the gap this connection closes: IndiaMART sends the enquiry to us by itself, and the agent rings without anybody opening the app.",
        },
        {
          kind: "script",
          caption: "An example of how such a call can go (in Telugu, shown here in English)",
          lines: [
            { who: "Agent", says: "Hello, am I speaking with Suresh? I am the AI assistant for Sri Lakshmi Packaging. You asked on IndiaMART about brown packing tape." },
            { who: "Buyer", says: "Yes. What is the rate?" },
            { who: "Agent", says: "It depends on the quantity. How many rolls do you need, and is it a one time order?" },
            { who: "Buyer", says: "Around five hundred rolls, every month." },
            { who: "Agent", says: "Thank you. I will pass that to the owner so he can give you the monthly rate. Is this number the right one for him to call today?" },
          ],
        },
        {
          kind: "p",
          text: "The agent can only quote what you have written into its knowledge. If your rates change with quantity or with raw material prices, let it collect the details and leave the number to you.",
        },
      ],
    },
    {
      id: "connect",
      heading: "Connecting takes two screens, ours and IndiaMART's",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Get your address", body: "In WHYB Voice open Lead sources & hours and press Add source. Choose Portal or CRM, then IndiaMART, and press Add lead source. Copy the address straight away, because it is shown only once." },
            { title: "Open the Push API in IndiaMART", body: "Sign in to the seller site, open Lead Manager, then the three dots menu, and choose Push API under Import/Export Leads." },
            { title: "Paste the address", body: "If we are not in the list of CRMs, choose Other, type a name and paste the address as the webhook URL. IndiaMART sends an OTP to your main mobile number to confirm." },
            { title: "Test it from both ends", body: "Press Test in IndiaMART. Then look at Recent deliveries on our screen: the test should be there, marked as accepted or with the reason it was not." },
          ],
        },
        {
          kind: "p",
          text: "IndiaMART's help page says the Push API is for paid sellers with an active base subscription, and that its technical team does not help with the set-up. If the menu is missing, ask IndiaMART about your plan first. On our side, live calls start after your identity check is done and you have agreed not to make cold calls. [Read their page](https://help.indiamart.com/knowledge-base/integration-of-indiamarts-lead-manager-crm-push-api-with-third-party-crms-real-time-push-of-leads).",
        },
      ],
    },
    {
      id: "which-leads",
      heading: "Not every IndiaMART lead gets a call",
      blocks: [
        {
          kind: "p",
          text: "IndiaMART marks each lead with a type. We use that mark to decide, because a person who wrote to you has asked to hear from you, and a person whose lead you bought has not.",
        },
        {
          kind: "table",
          caption: "What happens to each type of IndiaMART lead",
          head: ["IndiaMART calls it", "What it means", "What we do"],
          rows: [
            ["Direct enquiry (W)", "The buyer sent an enquiry to you", "Saved and called"],
            ["PNS call (P)", "The buyer rang your IndiaMART number", "Saved and called"],
            ["WhatsApp enquiry (WA)", "The buyer wrote on WhatsApp", "Saved and called"],
            ["Buy-lead (B)", "You bought this lead", "Saved only"],
            ["Catalog view (BIZ)", "Somebody looked at your catalogue", "Saved only"],
          ],
        },
        {
          kind: "p",
          text: "An enquiry older than seven days is also saved without a call. Buyers on your [do-not-call list](/legal/acceptable-use#dnd) are not rung. If the same enquiry is sent twice, the buyer still gets one call.",
        },
      ],
    },
    {
      id: "fields",
      heading: "What we read from IndiaMART",
      blocks: [
        {
          kind: "list",
          items: [
            "The buyer's mobile number, name, email, city and company.",
            "The product name and the message they typed, which the agent uses to open the call.",
            "The enquiry's own number, type and time, so we can spot repeats and old leads.",
          ],
        },
        {
          kind: "p",
          text: "When IndiaMART has no name it sends a stand-in such as IndiaMART Buyer. We drop it, so the agent does not greet anybody by that name. Nothing goes the other way: we do not reply to enquiries inside IndiaMART, change your catalogue, buy leads or mark a lead as contacted there.",
        },
      ],
    },
    {
      id: "control",
      heading: "You choose the agent, the hours and the second try",
      blocks: [
        {
          kind: "p",
          text: "The agent is picked in the Follow-up called Call new leads, along with how long to wait and whether to try again if nobody picks up. The same Lead sources & hours screen holds your calling days, holidays and hours, always inside 9 am to 9 pm. For an enquiry that comes at midnight you pick one of these: call when you open, three hours after you open, the next day, or hold it until you say so.",
        },
        {
          kind: "note",
          title: "Have a dealer line and a retail line?",
          text: "All new leads follow the one calling plan. If wholesale buyers need a different talk, write that into the agent: ask the quantity first, then follow one path or the other.",
        },
      ],
    },
    {
      id: "trouble",
      heading: "If something breaks",
      blocks: [
        {
          kind: "list",
          items: [
            "You changed the address: the old one can keep working for up to a day while you paste the new one. After that IndiaMART's pushes are refused.",
            "The push keeps failing: IndiaMART says it retries, and that it switches the Push API off after more than 48 hours of failures. Turn it on again in Lead Manager.",
            "Calls stopped but leads still arrive: check that Call new leads is on and that you have call balance.",
            "You switched the source off in WHYB Voice: new pushes are turned away until you switch it on.",
          ],
        },
        {
          kind: "p",
          text: "A person is still the right one for a large order, a custom drawing or a buyer who wants to bargain. Use the agent to reach them early and sort them, then ring the serious ones yourself. A call on {{voice}} costs {{price}}, and an unanswered try is free. You can work out a month on the [pricing page](/pricing).",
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
  updated: "2026-12-23",
  related: ["/jobs/lead-call", "/integrations/website-forms", "/integrations/google-sheets"],
  closing: "Let the next IndiaMART enquiry ring itself back",
};
