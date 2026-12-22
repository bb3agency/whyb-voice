import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "choosing-a-telugu-ai-voice-agent",
  title: "How to choose a Telugu AI voice agent",
  description:
    "Test any Telugu AI voice agent on your own phone before you pay: mixed Telugu and English, village names, prices, interruptions, noise and asking for a person.",
  heading: "Choosing a Telugu AI voice agent: test it yourself",
  answer:
    "Do not choose from a demo video or an accuracy figure. Ring the agent from your own phone and speak the way your customers speak: Telugu with English words, a village name, a price, a time, with a fan or traffic behind you. Then compare what it wrote down with what you said.",
  sections: [
    {
      id: "why",
      heading: "Why a demo tells you little",
      blocks: [
        {
          kind: "p",
          text: "A demo is usually a clear voice, in a quiet room, saying lines somebody planned. Your callers ring from a bus stop, start in Telugu, say half the sentence in English, and change their mind. A percentage has the same trouble. Ask whose voices it was measured on, on which kind of phone line, and what counted as correct. If the seller cannot say, treat the number as advertising.",
        },
        {
          kind: "p",
          text: "Judge two things separately. One is how the voice sounds, which you can tell in ten seconds. The other is whether it understood, and you only learn that from what it wrote down afterwards. A pleasant voice that saved the wrong phone number has lost you a customer.",
        },
      ],
    },
    {
      id: "eight-tests",
      heading: "Eight tests to run with any seller",
      blocks: [
        {
          kind: "table",
          caption: "Say these in your own Telugu. The words here only describe what to say.",
          head: ["Test", "What to say", "A good agent", "A warning sign"],
          rows: [
            ["Mixed speech", "A question in Telugu using the English words your customers use, such as appointment, fees, delivery", "Answers in the same easy mix", "Goes stiff and bookish, or switches fully to English"],
            ["Names", "Your full name, then a less common surname", "Says it back or asks again", "Carries on, and the record shows another name"],
            ["Village names", "A small village and its mandal, not the district town", "Repeats it for you to confirm", "Writes the nearest big town"],
            ["Phone numbers", "Ten digits, once quickly and once with a pause in the middle", "Waits for all ten and reads them back", "Cuts in after five digits"],
            ["Prices", "An amount in lakhs, then one like twelve hundred and fifty", "Repeats the amount as people say it", "Drops a zero, or reads out single digits"],
            ["Times", "\"Not tomorrow, the day after, in the evening\"", "Names the day and the hour, and asks if that is right", "Books tomorrow"],
            ["Interrupting", "Start talking while it is in the middle of a long answer", "Stops and deals with what you said", "Talks to the end, or starts again from the top"],
            ["Noise", "Ring from the road, or stand beside a running mixer", "Asks you to repeat what it missed", "Guesses, or goes silent"],
          ],
        },
        {
          kind: "p",
          text: "Ask two more people to do the same: an older relative, and someone from a different district. If the seller lets you test only on their website with a headset, you have not tested a phone call.",
        },
      ],
    },
    {
      id: "hard-questions",
      heading: "Then ask it three awkward questions",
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
            "Is it honest? It should say it is an AI when asked, in the language of the call.",
            "Does it admit what it does not know? Ask for something you never told it. An invented price is worse than no answer.",
            "Can a caller reach a person? Ask what happens at 8 pm, and what happens when nobody picks up.",
          ],
        },
      ],
    },
    {
      id: "score",
      heading: "Score what it wrote down",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Write your own answers first", body: "Before each call, note the name, village, number, amount and time you will give." },
            { title: "Open the record after the call", body: "Compare it line by line. Count a field as right only if your staff could act on it without ringing back." },
            { title: "Listen to one bad call", body: "Did it mishear you, or did it hear you and answer badly? A wrong answer can often be fixed in the script. Poor hearing usually cannot be fixed by you." },
            { title: "Work out the price of a real month", body: "Ask about minimum fees, how part-minutes are counted, and whether unanswered calls are charged." },
          ],
        },
        {
          kind: "p",
          text: "Pick the six tests closest to your own calls. Five details over six calls is thirty small checks. That is about an hour of work, and it is about your callers and not somebody else's.",
        },
      ],
    },
    {
      id: "ours",
      heading: "How ours is built, and what we cannot tell you",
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
          title: "Why we quote no score",
          text: "The table says what the agent is made to do. How well it does it depends on your callers, and we have not measured that across districts, village names and noisy lines, so we print no percentage. Judge us by the eight tests above, with your own voice.",
        },
        {
          kind: "p",
          text: "Our free trial places test calls to your own phone at no charge. After that, talk time is {{prices}}. Listen to a few voices first, because they are a matter of taste. The [Telugu page](/telugu) explains what the agent does in the language, and the [security page](/security) says where each part of a call is handled.",
        },
        {
          kind: "p",
          text: "An agent is the wrong choice if your callers are mostly upset, unwell or very old, or if each call needs judgement. Keep a person on that line, and let the agent take only the calls nobody could answer.",
        },
      ],
    },
  ],
  sources: [],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/telugu", "/security", "/guides/forward-your-number-to-an-ai-agent", "/guides/how-fast-to-call-a-new-lead"],
  closing: "Run the eight tests on our agent, on your own phone",
};
