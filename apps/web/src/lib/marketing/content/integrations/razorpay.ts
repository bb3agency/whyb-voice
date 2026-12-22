import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "razorpay",
  service: "Razorpay",
  logo: "razorpay",
  does: "Makes a payment link in your own Razorpay account and sends it to the caller on WhatsApp.",
  group: "during-the-call",
  title: "Send a Razorpay payment link while on the phone",
  description:
    "Let a phone agent send a Razorpay payment link on WhatsApp during the call, within limits you set. The money goes to your account. Set-up, safety and limits.",
  heading: "Take an advance on the phone, without anybody reading out a card number",
  answer:
    "Your phone agent can make a Razorpay payment link while the caller is on the line and send it on WhatsApp. The caller pays on Razorpay's page and the money goes to your own Razorpay account. You need Razorpay keys, a connected WhatsApp number and an approved message.",
  sections: [
    {
      id: "why-link",
      heading: "Why a link and not the card number",
      blocks: [
        {
          kind: "p",
          text: "Nobody should say a card number, a UPI PIN or an OTP to a phone agent, or to a person at your desk for that matter. With a link the caller sees your business name and the amount on a payment page and pays in the way they are used to. Razorpay [lists](https://razorpay.com/docs/payments/payment-links/) UPI, cards, net banking and wallets among the choices.",
        },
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
          text: "Notice the last line. The agent can send a link, but it cannot see whether you were paid. Write your script so that it never says the date is confirmed.",
        },
      ],
    },
    {
      id: "limits-you-set",
      heading: "You decide the amounts",
      blocks: [
        {
          kind: "table",
          caption: "The settings in Send a payment link",
          head: ["Setting", "Choices", "A sensible start"],
          rows: [
            ["Amount", "Always the same, or the agent says how much", "Always the same"],
            ["Smallest and largest", "From ₹1 up to ₹5,00,000", "Close to your real fees"],
            ["Link expires after", "20 minutes to 7 days", "1,440 minutes, which is one day"],
            ["What the payment is for", "Text shown on the payment page", "Booking advance, hall"],
            ["Message", "Your approved WhatsApp message with blanks for link, amount and purpose", "One short sentence"],
          ],
        },
        {
          kind: "p",
          text: "If the agent hears fifty thousand where the caller said fifteen, the largest amount is your safety net. Anything outside your range is refused before Razorpay is even asked. A caller cannot talk the agent past it.",
        },
      ],
    },
    {
      id: "set-up",
      heading: "Set it up in this order",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Connect WhatsApp first", body: "The link travels by WhatsApp and there is no SMS version. See [the WhatsApp page](/integrations/whatsapp) for ways to connect." },
            { title: "Make your Razorpay keys", body: "In the Razorpay Dashboard open Account & Settings, then Websites & API keys, and generate a key in Live mode. Razorpay lets only an Owner or Admin do this, and may check your website first." },
            { title: "Save both halves at once", body: "Razorpay does not display the Key Secret again later. Download it, and keep it out of chat groups." },
            { title: "Paste them here", body: "On Integrations choose Add a key, then Razorpay keys, and paste the Key ID and Key Secret. The Test button reads one payment to see that the keys work. It takes no money." },
            { title: "Add it to calls", body: "Under Used on calls pick Send a payment link, fill in the table above and choose which agents may send one." },
            { title: "Pay yourself one rupee", body: "Set the amount to ₹1, call your agent and pay the link. Refund it in Razorpay if you like." },
          ],
        },
        {
          kind: "p",
          text: "Keys made in Razorpay's test mode produce links that nobody can pay for real. Check that you copied the live pair. Payment links do not work during our free trial either; they start once your account is live.",
        },
      ],
    },
    {
      id: "money",
      heading: "What happens in your Razorpay account",
      blocks: [
        {
          kind: "list",
          items: [
            "Each link appears among your payment links, with the amount and purpose.",
            "It is for the full amount in rupees. Paying in parts is not allowed.",
            "Razorpay's own SMS, email and reminders are off for these links, so the caller gets one message and not three.",
            "Settlement, fees and refunds are between you and Razorpay. We take no share and never hold the money.",
          ],
        },
        {
          kind: "p",
          text: "Apart from making links, the only thing we ask Razorpay for is that one payment when you press Test. We do not refund, change or cancel anything, or read your bank details.",
        },
      ],
    },
    {
      id: "campaigns",
      heading: "Different fees on different lines",
      blocks: [
        {
          kind: "p",
          text: "A coaching centre may want ₹500 for a mock test on its public line, and a ₹2,000 seat fee in the campaign to students who already enquired. Open the campaign, go to Integrations, Customise, and change the amount there. Everything else keeps the shared setting. Switch it off on lines where money should never come up, such as a complaints line.",
        },
      ],
    },
    {
      id: "fails",
      heading: "When the link does not reach the caller",
      blocks: [
        {
          kind: "table",
          caption: "What the agent does in each case",
          head: ["Problem", "What the caller hears", "What is left behind"],
          rows: [
            ["Caller says no to WhatsApp", "The agent moves on", "No link is made"],
            ["Amount outside your range", "That it cannot send that amount", "No link is made"],
            ["WhatsApp could not deliver it to the service", "That your team will send it", "An unpaid link in Razorpay that runs out by itself"],
            ["Keys were changed in Razorpay", "That it could not make the link now", "An entry in Needs attention"],
          ],
        },
        {
          kind: "p",
          text: "One call makes at most two links, so a confused caller does not end up with five. For large payments, or for somebody who is worried about fraud, let a person ring from your known office number. That worry is healthy and an agent should not argue with it.",
        },
      ],
    },
  ],
  sources: [
    { label: "Razorpay Docs, API keys", href: "https://razorpay.com/docs/payments/dashboard/account-settings/api-keys/", read: "2026-12-23" },
    { label: "Razorpay Docs, Payment Links", href: "https://razorpay.com/docs/payments/payment-links/", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/integrations/whatsapp", "/integrations/google-calendar", "/jobs/campaigns"],
  closing: "Ask for the advance while the caller is still interested",
};
