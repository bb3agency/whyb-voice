import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "ivr-vs-ai-phone-agent",
  title: "IVR or AI phone agent: which does your line need?",
  description:
    "When a press-one IVR menu is enough for a business line, when callers need an AI agent that listens, and the same call written out both ways.",
  heading: "IVR or AI agent: start with what your callers ask",
  answer:
    "An IVR plays a menu and sends the caller where the key they press leads. An AI agent listens, answers and writes down what was said. If nearly all your callers want one of two or three fixed things, a menu is enough. If they ring with questions, or ring to buy, you need something that can talk.",
  sections: [
    {
      id: "same-call",
      heading: "One caller, two ways of answering",
      blocks: [
        {
          kind: "p",
          text: "Say you repair water purifiers. Mrs Rani's purifier is leaking and she wants to know if you come to her area today. First, the menu.",
        },
        {
          kind: "script",
          caption: "Example only: the call through a keypad menu",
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
          kind: "p",
          text: "The menu did its job. It sent her to service. Nobody was free there, and you are left with a number and no idea what she wanted. Now the agent.",
        },
        {
          kind: "script",
          caption: "Example only: the same call answered by an agent (in Telugu)",
          lines: [
            { who: "Agent", says: "Hello, purifier service. How can I help?" },
            { who: "Caller", says: "Water is leaking under my purifier. Do you come to Patamata?" },
            { who: "Agent", says: "Yes, we cover Patamata. Please close the tap that feeds it for now. Which model is it, if you know?" },
            { who: "Caller", says: "I do not know. It is about three years old. How much will it cost?" },
            { who: "Agent", says: "The visit charge is 300 rupees, and the technician tells you the cost of any part before fitting it. Shall I put you down for this evening, between five and seven?" },
            { who: "Caller", says: "Yes. Am I talking to a computer?" },
            { who: "Agent", says: "Yes, I am an AI assistant for the service centre. I have your visit for this evening. Is this number the right one for the technician to ring?" },
          ],
        },
        {
          kind: "p",
          text: "The area, the charge and the advice about the tap are there because the owner wrote them down first. An agent knows what you tell it. Asked something you never wrote down, it says it does not know and offers a call back.",
        },
      ],
    },
    {
      id: "menu-enough",
      heading: "When the menu is the right choice",
      blocks: [
        {
          kind: "list",
          items: [
            "Two or three departments, each with someone who does pick up.",
            "The same message for everyone: a holiday notice, a changed address, timings that must be read out word for word.",
            "Callers who must type something private, such as a PIN. Nobody should say a PIN aloud on a bus.",
            "Callers who ring often and know their key already.",
            "A menu that costs you less each month and loses you no one. Ask the seller for its monthly price, then use your missed calls to judge the second half.",
          ],
        },
        {
          kind: "p",
          text: "A menu also cannot give a wrong answer, because it gives only the ones you recorded. If that matters more to you than anything else on this page, keep the menu.",
        },
      ],
    },
    {
      id: "menu-fails",
      heading: "Signs that callers have outgrown it",
      blocks: [
        {
          kind: "p",
          text: "Ring your own number from a friend's phone and time how long it takes to reach a useful sentence. Then look for these.",
        },
        {
          kind: "list",
          items: [
            "Many calls end inside the menu.",
            "Most people press the key for “speak to us”, whatever they want.",
            "Older customers ask someone else to make the call for them.",
            "You added a fifth option, then a menu under it.",
            "Your team rings back and begins with “you had called us?”, because nothing was noted.",
          ],
        },
      ],
    },
    {
      id: "differences",
      heading: "What changes for you, point by point",
      blocks: [
        {
          kind: "table",
          caption: "A plain keypad menu beside our agent",
          head: ["", "Keypad menu", "Our agent"],
          rows: [
            ["The caller", "Presses keys", "Speaks Telugu, Hindi or English"],
            ["To set it up", "Record messages, choose keys", "Write down prices, areas, hours and what to ask"],
            ["To change a price", "Record that message again", "Edit the line of text"],
            ["You get afterwards", "A call log, and any message left", "Name, need, a good time to ring, and a summary of the call"],
            ["It can also", "Send the call to a phone", "Book a visit in your calendar, send a WhatsApp, or put the caller through to a person"],
            ["Where it goes wrong", "The need fits no key", "Noise or a bad line makes it hear a word wrongly"],
            ["You pay", "Ask the seller", "{{price.clear}} of talk on Clear, and {{price.number}} for the number"],
          ],
        },
        {
          kind: "p",
          text: "Take the row about mistakes seriously. On a noisy road an agent can hear fifteen as fifty. Have it repeat dates, amounts and numbers back, as you would ask a new employee to do, and read the first week's transcripts yourself.",
        },
      ],
    },
    {
      id: "both",
      heading: "You can keep the menu and add an agent",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Pick the option that goes unanswered", body: "It is often the one for new customers, or the one for after closing time." },
            { title: "Get a number for the agent", body: "It is an ordinary phone number, so whatever can ring a phone can ring it." },
            { title: "Point that one option at it", body: "Ask your menu's provider to send the key to that number. The other keys stay as they are." },
            { title: "Compare after two weeks", body: "Count how many callers on that key left you something to act on, before and after." },
          ],
        },
        {
          kind: "p",
          text: "If you have no menu today, you do not need one first. Your mobile or landline can [forward the calls you cannot take](/jobs/receptionist) straight to an agent.",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/guides/ai-receptionist-for-small-business", "/telugu", "/pricing"],
  closing: "Ring an agent of your own and ask it what your callers ask",
};
