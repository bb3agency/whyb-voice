import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "your-own-api",
  service: "Your own API",
  logo: null,
  does: "Asks your own software a question in the middle of a call, such as order status or stock.",
  group: "during-the-call",
  title: "Connect a phone agent to your own software or API",
  description:
    "Your phone agent can ask your billing, stock or booking software during a call and speak the answer. What your developer builds, the limits, and the safeguards.",
  heading: "Let the agent look things up in your own software",
  answer:
    "If your software has a web address that answers questions, your phone agent can use it during a call: order status, stock, a due amount, a token number. Your developer gives us an https address, says what to send, and the agent speaks the reply in ordinary words.",
  sections: [
    {
      id: "ideas",
      heading: "What owners use this for",
      blocks: [
        {
          kind: "table",
          caption: "Examples of one question and one answer",
          head: ["Caller asks", "We send your software", "It replies", "Agent says"],
          rows: [
            ["Is my saree order ready?", "The caller's number", "Order 412, ready, closes 8 pm", "Your order is ready. The shop is open until eight."],
            ["Do you have 20 mm pipe?", "Item asked for", "In stock, 60 lengths", "Yes, we have it in stock."],
            ["What is my due?", "Loan or customer number", "₹2,150 by the 5th", "Two thousand one hundred and fifty, by the fifth."],
            ["Note a complaint", "Flat number and problem", "Ticket 88", "I have noted it. Your ticket number is eighty eight."],
          ],
        },
        {
          kind: "p",
          text: "Off the shelf software often has an API too. Ask its support team whether it can answer by web address and with what key. If your records are in a spreadsheet, you do not need this page: the agent can read [Google Sheets](/integrations/google-sheets) to know who is calling.",
        },
      ],
    },
    {
      id: "build",
      heading: "What your developer has to build",
      blocks: [
        {
          kind: "list",
          items: [
            "An https address on the public internet that accepts GET or POST. Addresses inside your office network are refused, and redirects are not followed.",
            "A key, if you want one. By default we send it as `Authorization: Bearer` followed by your key. The header can be changed. It is sent to your address and nowhere else.",
            "A quick answer. We wait about four seconds. On a phone call even three feel long, so aim for under one.",
            "A small answer in JSON. Send the two or three facts the agent needs and not the whole customer file.",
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
          text: "Each value we send is one of three kinds: fixed text, something the call already knows such as the caller's number, or something the agent asks for, such as an order number. You name each one and write a line that tells the agent what it means.",
        },
      ],
    },
    {
      id: "switch-on",
      heading: "Where it is switched on",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Save the key", body: "Integrations, Add a key, Your own API key. Skip this if your address needs none." },
            { title: "Add the question", body: "Under Used on calls choose Use your own API. Enter the method, the address and the values to send." },
            { title: "Explain when to ask", body: "Write it as you would to a new clerk: use this when somebody asks whether their order is ready." },
            { title: "Allow it", body: "Choose the agents. Then on any campaign or line you can switch it off, or point it at another branch's address." },
            { title: "Try it", body: "Open it on the agent's page, run it once with a real order number and read the answer the agent would get." },
          ],
        },
        {
          kind: "p",
          text: "There is a second use of the same idea. Under Know who is calling you can choose your own API, and we ask it about the number as the call begins, so the agent can greet a regular by name.",
        },
      ],
    },
    {
      id: "safety",
      heading: "Safeguards on the way in and out",
      blocks: [
        {
          kind: "p",
          text: "Your reply passes through a filter before the agent reads it. Phone numbers, email addresses and card numbers are hidden, so do not design an answer that depends on the agent reading a mobile number aloud. Very long replies are cut short.",
        },
        {
          kind: "p",
          text: "Remember that a caller's number can be faked and phones are shared at home. If the answer is private, such as a balance or a medical result, have the agent ask for something else as well, and let your software check both before it says anything.",
        },
        {
          kind: "note",
          title: "Requests that change something",
          text: "If a POST gets no answer, we do not send it again, because your side may have done the work already. The agent tells the caller it could not confirm. Your developer can then find the request in your own log.",
        },
      ],
    },
    {
      id: "other-way",
      heading: "Getting results out, and starting calls from your side",
      blocks: [
        {
          kind: "table",
          caption: "Three more doors for developers",
          head: ["You want", "Use"],
          rows: [
            ["To be told when a call ends or a lead arrives", "Send results to, Your own system. A signed webhook, checked with the `X-Whyb-Signature` header"],
            ["To place calls or add leads from your code", "An API key, made by the owner under Integrations, API keys"],
            ["To see recent changes at your own pace", "The events feed, which keeps 30 days"],
          ],
        },
        {
          kind: "p",
          text: "Webhook messages hide phone numbers unless you ask for them. If your server is down we try eight times over about a day. After three days of failure we pause it and hold what is waiting, until you press Resume. The [developer page](/developers) lists every address and event.",
        },
      ],
    },
    {
      id: "bad-day",
      heading: "When your server is having a bad day",
      blocks: [
        {
          kind: "p",
          text: "The call goes on. The agent says it cannot check just now, offers to take the question down, and your team rings back. Repeated failures appear in Needs attention with the reason, for example no answer in time or key refused. We cannot repair your server, and we do not store a copy of your data to answer from while it is down.",
        },
        {
          kind: "p",
          text: "Be honest about whether you need it. If the answer changes once a month, like fees or opening hours, put it in the agent's knowledge. A live connection is for facts that change by the hour, and it needs somebody who will keep it running.",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/developers", "/integrations/google-sheets", "/integrations/website-forms", "/jobs/receptionist"],
  closing: "Give your developer this page, and your agent real answers",
};
