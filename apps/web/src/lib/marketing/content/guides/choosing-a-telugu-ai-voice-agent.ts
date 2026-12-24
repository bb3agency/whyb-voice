import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "choosing-a-telugu-ai-voice-agent",
  title: "How to choose a Telugu AI voice agent",
  description:
    "Test any Telugu AI voice agent on your own phone before you pay: mixed Telugu and English, village names, prices, interruptions, noise and asking for a person.",
  heading: "Choosing a Telugu AI voice agent",
  answer:
    "Call the agent from your own phone and speak the way your customers speak: Telugu with English words, a village name, a price, a time. Then compare what it wrote down with what you said. A demo video or an accuracy figure will not tell you this.",
  sections: [
    {
      id: "why",
      heading: "What to judge",
      blocks: [
        {
          kind: "p",
          text: "Judge how the voice sounds and whether it understood you. You learn the second from what it wrote down.",
        },
        {
          kind: "p",
          text: "If a seller gives you a percentage, ask whose voices it was measured on, on which kind of phone line, and what counted as correct. If the seller cannot say, treat the number as advertising.",
        },
      ],
    },
    {
      id: "eight-tests",
      heading: "Eight tests for any agent",
      blocks: [
        {
          kind: "table",
          caption: "Say these in your own Telugu. The words here only describe what to say.",
          head: ["Test", "What to say", "A good agent", "A warning sign"],
          rows: [
            ["Mixed speech", "A Telugu question with the English words your customers use", "Answers in the same easy mix", "Sounds bookish, or switches fully to English"],
            ["Names", "Your full name, then a less common surname", "Says it back or asks again", "Carries on, and the record shows another name"],
            ["Village names", "A small village and its mandal, not the district town", "Repeats it for you to confirm", "Writes the nearest big town"],
            ["Phone numbers", "Ten digits, with a pause in the middle", "Waits for all ten and reads them back", "Cuts in after five digits"],
            ["Prices", "An amount in lakhs, then one like twelve hundred and fifty", "Repeats the amount as people say it", "Drops a zero, or reads out single digits"],
            ["Times", "\"Not tomorrow, the day after, in the evening\"", "Names the day and the hour, and asks if that is right", "Books tomorrow"],
            ["Interrupting", "Start talking during a long answer", "Stops and deals with what you said", "Talks to the end, or starts again"],
            ["Noise", "Call from the road, or beside a running mixer", "Asks you to repeat what it missed", "Guesses, or goes silent"],
          ],
        },
        {
          kind: "p",
          text: "Ask two more people to do the same: an older relative, and someone from a different district. Use a phone call for the test.",
        },
      ],
    },
    {
      id: "hard-questions",
      heading: "An example call",
      blocks: [
        {
          kind: "script",
          caption: "Example of a test call to a clinic's agent, held in Telugu and written here in English",
          lines: [
            { who: "You", says: "(in Telugu) Are you a person or a machine?" },
            { who: "Agent", says: "(in Telugu) I am the clinic's AI assistant. I can book a visit or take a message." },
            { who: "You", says: "(in Telugu) Does the doctor treat my cousin's skin problem for free?" },
            { who: "Agent", says: "(in Telugu) I do not have that information. Shall I ask the clinic to call you?" },
            { who: "You", says: "(in Telugu) No, let me talk to somebody now." },
            { who: "Agent", says: "(in Telugu) I will try the front desk. Please stay on the line." },
          ],
        },
        {
          kind: "list",
          items: [
            "It should say it is an AI when asked, in the language of the call.",
            "It should say so when it does not know.",
            "It should put a caller through to a person. Ask what happens at 8 pm, and when nobody picks up.",
          ],
        },
      ],
    },
    {
      id: "score",
      heading: "How to score it",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Write your own answers first", body: "Before each call, note the name, village, number, amount and time you will give." },
            { title: "Open the record after the call", body: "Compare it line by line. Count a detail as right only if your staff could act on it and not call again." },
            { title: "Listen to one bad call", body: "Check whether it misheard you, or heard you and answered badly. A wrong answer can often be fixed in the script. Poor hearing usually cannot be fixed by you." },
            { title: "Work out the price of a real month", body: "Ask about minimum fees, how part-minutes are counted, and whether unanswered calls are charged." },
          ],
        },
      ],
    },
    {
      id: "ours",
      heading: "What our agent does",
      blocks: [
        {
          kind: "table",
          caption: "Our agent against the same tests",
          head: ["Test", "What it is made to do"],
          rows: [
            ["Mixed speech", "Keeps to Telugu and uses the everyday English words people mix in"],
            ["Numbers and prices", "Says a phone number digit by digit and a price in words, and reads back a number, name, date or amount for a yes"],
            ["Interrupting", "Stops when you speak real words over it. A cough, or a short sound that only shows you are listening, does not stop it."],
            ["A noisy line", "When a fan or a road hides the end of your sentence, it stops waiting after about two seconds without a new word"],
            ["Asking for a person", "Puts the caller through to the staff phone you chose, during the hours you set. Otherwise it takes a call-back request."],
          ],
        },
        {
          kind: "note",
          title: "We have no accuracy score",
          text: "How well it does these depends on your callers. We have not measured that across districts, village names and noisy lines, so we print no percentage.",
        },
        {
          kind: "p",
          text: "Our free trial places test calls to your own phone at no charge. After that, talk time is {{prices}}. See [the Telugu page](/telugu) for what the agent does in the language, and [the security page](/security) for where each part of a call is handled.",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/telugu", "/security", "/guides/forward-your-number-to-an-ai-agent", "/guides/how-fast-to-call-a-new-lead"],
  closing: "Try it on your own phone",
};
