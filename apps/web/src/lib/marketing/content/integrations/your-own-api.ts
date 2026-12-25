import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "your-own-api",
  service: "Your own API",
  logo: null,
  does: "Checks order status or stock in your own software.",
  group: "during-the-call",
  title: "Connect a phone agent to your own software or API",
  description:
    "Your phone agent can ask your billing, stock or booking software during a call and speak the answer. What your developer builds, the limits, and the safeguards.",
  heading: "Connect your own software or API",
  answer:
    "Your agent can ask your own software for order status, stock or an amount due during a call. Your developer gives us an https address and says what to send.",
  sections: [
    {
      id: "ideas",
      heading: "What it can answer",
      blocks: [
        {
          kind: "table",
          caption: "Examples of one question and one answer",
          head: ["Caller asks", "We send your software", "It replies", "Agent says"],
          rows: [
            ["Is my saree order ready?", "The caller's number", "Order 412, ready, closes 8 pm", "Your order is ready. The shop is open until eight."],
            ["Do you have 20 mm pipe?", "Item asked for", "In stock, 60 lengths", "Yes, we have it in stock."],
            ["What is my due?", "Loan or customer number", "₹2,150 by the 5th", "Two thousand one hundred and fifty, by the fifth."],
          ],
        },
        {
          kind: "p",
          text: "For records in a spreadsheet, use [Google Sheets](/integrations/google-sheets). Put facts that rarely change, like fees or opening hours, in the agent's knowledge.",
        },
      ],
    },
    {
      id: "build",
      heading: "For your developer",
      blocks: [
        {
          kind: "list",
          items: [
            "An https address on the public internet that accepts GET or POST. Addresses inside your office network are refused, and redirects are not followed.",
            "A key, if you want one. By default we send it as `Authorization: Bearer` followed by your key. The header can be changed. It is sent to your address and nowhere else.",
            "A quick answer. We wait about four seconds, so aim for under one.",
            "A small answer in JSON, with the two or three facts the agent needs.",
          ],
        },
        {
          kind: "script",
          caption: "An example request and reply for an order check",
          lines: [
            { who: "We send", says: "`GET https://shop.example/api/order?phone=%2B919876543210`" },
            { who: "You reply", says: "`{\"order\": \"412\", \"status\": \"ready\", \"pickup_until\": \"8 pm\"}`" },
          ],
        },
        {
          kind: "p",
          text: "Each value we send is fixed text, something the call already knows such as the caller's number, or something the agent asks for, such as an order number. You name each one and write a line that tells the agent what it means.",
        },
      ],
    },
    {
      id: "switch-on",
      heading: "How to set it up",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Save the key", body: "On Integrations, press Add a key and choose Your own API key. Skip this if your address needs none." },
            { title: "Add the question", body: "Under Used on calls choose Use your own API. Enter the method, the address and the values to send." },
            { title: "Explain when to ask", body: "For example: use this when somebody asks whether their order is ready." },
            { title: "Choose your agents", body: "On any campaign or line you can switch it off, or point it at another branch's address." },
            { title: "Try it", body: "Open it on the agent's page, run it with a real order number and read the answer the agent would get." },
          ],
        },
        {
          kind: "p",
          text: "Under Know who is calling you can also choose your own API. We ask it about the number as the call begins, so the agent can greet a regular by name.",
        },
      ],
    },
    {
      id: "safety",
      heading: "Keep answers safe",
      blocks: [
        {
          kind: "p",
          text: "Phone numbers, email addresses and card numbers in your reply are hidden before the agent reads it.",
        },
        {
          kind: "p",
          text: "A caller's number can be faked, and phones are shared at home. For a private answer, such as a balance or a medical result, have the agent ask for something else as well, and let your software check both.",
        },
        {
          kind: "note",
          title: "Requests that change something",
          text: "If a POST gets no answer, we do not send it again, because your side may have done the work already. The agent tells the caller it could not confirm.",
        },
      ],
    },
    {
      id: "other-way",
      heading: "Webhooks and API keys",
      blocks: [
        {
          kind: "p",
          text: "To be told when a call ends, press Send results somewhere under Integrations and choose Your own system. To place calls or add leads from your code, the owner makes an API key under Integrations, API keys. The [developer page](/developers) lists every request and event.",
        },
      ],
    },
    {
      id: "bad-day",
      heading: "If it stops working",
      blocks: [
        {
          kind: "p",
          text: "The call goes on. The agent says it cannot check just now and offers to take the question down for your team. Repeated failures appear in Needs attention with the reason, for example no answer in time or key refused. We do not store a copy of your data to answer from.",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/developers", "/integrations/google-sheets", "/integrations/website-forms", "/jobs/receptionist"],
  closing: "Connect your own software",
};
