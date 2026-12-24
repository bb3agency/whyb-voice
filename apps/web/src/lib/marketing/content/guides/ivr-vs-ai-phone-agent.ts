import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "ivr-vs-ai-phone-agent",
  title: "IVR or AI phone agent: which does your line need?",
  description:
    "When a press-one IVR menu is enough for a business line, when callers need an AI agent that listens, and the same call written out both ways.",
  heading: "IVR or AI phone agent?",
  answer:
    "An IVR plays a menu and sends the caller where the key they press leads. An AI agent listens, answers and writes down what was said. If nearly all your callers want one of two or three fixed things, a menu is enough. If they call with questions, or to buy, choose an agent.",
  sections: [
    {
      id: "same-call",
      heading: "An example call, both ways",
      blocks: [
        {
          kind: "script",
          caption: "Example only: a water purifier service, through a keypad menu",
          lines: [
            { who: "Menu", says: "Welcome. For Telugu press 1, for Hindi press 2, for English press 3." },
            { who: "Caller", says: "(presses 1)" },
            { who: "Menu", says: "For a new purifier press 1. For service press 2. For our address press 3. To hear this again press 9." },
            { who: "Caller", says: "(presses 2)" },
            { who: "Menu", says: "All our staff are busy. Please hold, or leave a message after the tone." },
            { who: "Caller", says: "(hangs up)" },
          ],
        },
        {
          kind: "script",
          caption: "Example only: the same call answered by an agent (in Telugu)",
          lines: [
            { who: "Agent", says: "Hello, purifier service. How can I help?" },
            { who: "Caller", says: "Water is leaking under my purifier. Do you come to Patamata?" },
            { who: "Agent", says: "Yes, we cover Patamata. Please close the tap that feeds it for now." },
            { who: "Caller", says: "How much will it cost?" },
            { who: "Agent", says: "The visit charge is 300 rupees, and the technician tells you the cost of any part before fitting it. Shall I put you down for this evening, between five and seven?" },
            { who: "Caller", says: "Yes. Am I talking to a computer?" },
            { who: "Agent", says: "Yes, I am an AI assistant for the service centre. I have your visit for this evening. Is this number the right one for the technician to call?" },
          ],
        },
        {
          kind: "p",
          text: "The agent knew the area, the charge and the advice about the tap because the owner wrote them down first. For anything else it says it does not know and offers a call back.",
        },
      ],
    },
    {
      id: "menu-enough",
      heading: "When a menu is enough",
      blocks: [
        {
          kind: "list",
          items: [
            "You have two or three departments, each with someone who picks up.",
            "Everyone needs the same message: a holiday notice, a changed address, timings read out word for word.",
            "Callers must type something private, such as a PIN.",
            "Callers use the line often and know their key already.",
            "The menu costs you less each month and loses you no callers.",
          ],
        },
      ],
    },
    {
      id: "menu-fails",
      heading: "When callers need more",
      blocks: [
        {
          kind: "p",
          text: "Look for these signs:",
        },
        {
          kind: "list",
          items: [
            "Many calls end inside the menu.",
            "Most people press the key for “speak to us”, whatever they want.",
            "Older customers ask someone else to make the call for them.",
            "You added a fifth option, then a menu under it.",
            "Your team calls back and does not know what the person wanted.",
          ],
        },
      ],
    },
    {
      id: "differences",
      heading: "Side by side",
      blocks: [
        {
          kind: "table",
          caption: "A plain keypad menu beside our agent",
          head: ["What we compare", "Keypad menu", "Our agent"],
          rows: [
            ["The caller", "Presses keys", "Speaks Telugu, Hindi or English"],
            ["To set it up", "Record messages, choose keys", "Write down prices, areas, hours and what to ask"],
            ["To change a price", "Record that message again", "Edit the line of text"],
            ["You get afterwards", "A call log, and any message left", "Name, need, a good time to call, and a summary of the call"],
            ["It can also", "Send the call to a phone", "Book a visit in your calendar, send a WhatsApp, or put the caller through to a person"],
            ["Where it goes wrong", "The need fits no key", "Noise or a bad line makes it hear a word wrongly"],
            ["You pay", "Ask the seller", "For talk, {{price}}. For the number, {{price.number}}"],
          ],
        },
        {
          kind: "p",
          text: "On a noisy road an agent can hear fifteen as fifty. Have it repeat dates, amounts and numbers back, and read the first week's transcripts yourself.",
        },
      ],
    },
    {
      id: "both",
      heading: "Keep the menu, add an agent",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Pick the option that goes unanswered", body: "It is often the one for new customers, or the one for after closing time." },
            { title: "Get a number for the agent", body: "It is an ordinary phone number." },
            { title: "Point that one option at it", body: "Ask your menu's provider to send the key to that number. The other keys stay as they are." },
            { title: "Compare after two weeks", body: "Count how many callers on that key left you something to act on, before and after." },
          ],
        },
        {
          kind: "p",
          text: "You do not need a menu to start. Your mobile or landline can [forward the calls you cannot take](/jobs/receptionist) straight to an agent.",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/guides/ai-receptionist-for-small-business", "/telugu", "/pricing"],
  closing: "Try it on your own phone",
};
