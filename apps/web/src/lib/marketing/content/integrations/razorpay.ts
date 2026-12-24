import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "razorpay",
  service: "Razorpay",
  logo: "razorpay",
  does: "Sends a payment link from your own account on WhatsApp.",
  group: "during-the-call",
  title: "Send a Razorpay payment link while on the phone",
  description:
    "Let a phone agent send a Razorpay payment link on WhatsApp during the call, within limits you set. The money goes to your account. Set-up, safety and limits.",
  heading: "Razorpay payment links during a call",
  answer:
    "The agent makes a payment link during the call and sends it on WhatsApp. The caller pays on Razorpay's page, and the money goes to your own Razorpay account.",
  sections: [
    {
      id: "why-link",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "An invented example: a function hall in Eluru taking a booking advance",
          lines: [
            { who: "Caller", says: "We want the hall for the fourteenth of February." },
            { who: "Agent", says: "To hold the date there is an advance of five thousand rupees. I can send a payment link. Shall I send this on WhatsApp to this number?" },
            { who: "Caller", says: "Yes, please." },
            { who: "Agent", says: "It is on its way. The link is for five thousand rupees and works until this time tomorrow. The office will confirm once the payment is in." },
          ],
        },
        {
          kind: "p",
          text: "The caller sees your business name and the amount on a payment page, and does not say a card number, UPI PIN or OTP aloud. Razorpay [lists](https://razorpay.com/docs/payments/payment-links/) UPI, cards, net banking and wallets among the ways to pay.",
        },
        {
          kind: "p",
          text: "The agent cannot see whether you were paid. Write your script so that it never says the date is confirmed.",
        },
      ],
    },
    {
      id: "limits-you-set",
      heading: "You set the amounts",
      blocks: [
        {
          kind: "table",
          caption: "The settings in Send a payment link",
          head: ["Setting", "Choices"],
          rows: [
            ["Amount", "Always the same, or the agent says how much"],
            ["Smallest and largest", "From ₹1 up to ₹5,00,000"],
            ["Link expires after", "20 minutes to 7 days"],
            ["What the payment is for", "Text shown on the payment page"],
            ["Message", "Your approved WhatsApp message with blanks for link, amount and purpose"],
          ],
        },
        {
          kind: "p",
          text: "An amount outside your range is refused before Razorpay is asked.",
        },
      ],
    },
    {
      id: "set-up",
      heading: "How to set it up",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Connect WhatsApp first", body: "The link goes by WhatsApp, and there is no SMS version. See [the WhatsApp page](/integrations/whatsapp) for ways to connect." },
            { title: "Make your Razorpay keys", body: "In the Razorpay Dashboard open Account & Settings, then Websites & API keys, and generate a key in Live mode. Razorpay lets only an Owner or Admin do this, and may check your website first." },
            { title: "Save both halves at once", body: "Razorpay does not display the Key Secret again later. Download it and keep it private." },
            { title: "Paste them here", body: "On Integrations choose Add a key, then Razorpay keys, and paste the Key ID and Key Secret. The Test button reads one payment to see that the keys work. It takes no money." },
            { title: "Add it to calls", body: "Under Used on calls pick Send a payment link, fill in the settings above and choose which agents may send one." },
            { title: "Pay yourself one rupee", body: "Set the amount to ₹1, call your agent and pay the link." },
          ],
        },
        {
          kind: "p",
          text: "Nobody can pay for real on a link made with Razorpay's test mode keys, so check that you copied the live pair. Payment links do not work during our free trial. They start once your account is live.",
        },
      ],
    },
    {
      id: "money",
      heading: "In your Razorpay account",
      blocks: [
        {
          kind: "list",
          items: [
            "It is for the full amount in rupees. Paying in parts is not allowed.",
            "Razorpay's own SMS, email and reminders are off for these links, so the caller gets one message.",
            "Settlement, fees and refunds are between you and Razorpay. We take no share and never hold the money.",
            "We do not refund, change or cancel anything, or read your bank details.",
          ],
        },
      ],
    },
    {
      id: "campaigns",
      heading: "Change it for one campaign",
      blocks: [
        {
          kind: "p",
          text: "Open the campaign, go to Integrations, press Customise and change the amount. Switch it off on lines where money should not come up, such as a complaints line.",
        },
      ],
    },
    {
      id: "fails",
      heading: "If the link is not sent",
      blocks: [
        {
          kind: "table",
          caption: "What the agent does in each case",
          head: ["Problem", "What the caller hears", "What is left behind"],
          rows: [
            ["Caller says no to WhatsApp", "The agent moves on", "No link is made"],
            ["WhatsApp could not deliver it to the service", "That your team will send it", "An unpaid link in Razorpay that runs out by itself"],
            ["Keys were changed in Razorpay", "That it could not make the link now", "An entry in Needs attention"],
          ],
        },
        {
          kind: "p",
          text: "One call makes at most two links. For a large payment, or a caller worried about fraud, call them yourself from your known office number.",
        },
      ],
    },
  ],
  sources: [
    { label: "Razorpay Docs, API keys", href: "https://razorpay.com/docs/payments/dashboard/account-settings/api-keys/", read: "2026-12-23" },
    { label: "Razorpay Docs, Payment Links", href: "https://razorpay.com/docs/payments/payment-links/", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/integrations/whatsapp", "/integrations/google-calendar", "/jobs/campaigns"],
  closing: "Connect Razorpay",
};
