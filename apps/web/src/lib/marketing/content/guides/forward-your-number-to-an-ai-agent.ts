import type { ContentPageCopy } from "../types";

export const page: ContentPageCopy = {
  slug: "forward-your-number-to-an-ai-agent",
  title: "Call forwarding to an AI receptionist: codes and cost",
  description:
    "Keep the number your customers know and send missed or busy calls to an AI agent. Forwarding codes for Vi and Airtel, Jio's steps, how to stop it, and the cost.",
  heading: "Forward calls to an AI agent",
  answer:
    "You keep your number. Set call forwarding on your SIM so that calls you miss, calls while you are busy and calls while your phone is off go to the agent's number. Your phone still rings first, and you can switch forwarding off with a code.",
  sections: [
    {
      id: "choose",
      heading: "Which calls to send",
      blocks: [
        {
          kind: "table",
          caption: "Two ways to forward",
          head: ["You choose", "What your phone does", "Good for"],
          rows: [
            ["Only the calls you cannot take", "Rings first. The agent gets unanswered, busy and unreachable calls.", "An owner or a front desk who likes to answer"],
            ["Every call", "Does not ring for calls to this number", "A published number nobody sits beside, or a day the shop is shut"],
          ],
        },
        {
          kind: "p",
          text: "Forwarding changes incoming phone calls only. You can still call out from your number, and your SMS and WhatsApp stay on your phone.",
        },
      ],
    },
    {
      id: "codes",
      heading: "Codes for Vi and Airtel",
      blocks: [
        {
          kind: "p",
          text: "Open the phone's dialler, type the code with the agent's number in place of NUMBER, and press call. Wait for the message that says it worked.",
        },
        {
          kind: "table",
          caption: "Forwarding codes, read on the operators' pages on 23 December 2026",
          head: ["Send the call when", "Switch on", "Switch off"],
          rows: [
            ["You do not answer", "*61*NUMBER#", "##61#"],
            ["Your line is busy", "*67*NUMBER#", "##67#"],
            ["Your phone is off or has no signal", "*62*NUMBER#", "##62#"],
            ["Always, every call", "*21*NUMBER#", "##21#"],
            ["Stop all forwarding (on Vi's page)", "Not needed", "##002#"],
          ],
        },
        {
          kind: "p",
          text: "[Vi's own page](https://www.myvi.in/blog/how-to-activate-and-deactivate-call-forwarding-code-on-vi) lists these codes. [Airtel's page](https://www.airtel.in/blog/airtel-app/call-forwarding-in-airtel/) gives the same numbers but leaves off the first star, which the published mobile standard requires.",
        },
        {
          kind: "p",
          text: "To choose how long your phone rings first, the standard adds the seconds at the end of the \"do not answer\" code: *61*NUMBER**20# asks for 20 seconds. It allows 5 to 30, in steps of 5. Neither operator's page mentions this, so test whether your network follows it.",
        },
      ],
    },
    {
      id: "jio-bsnl",
      heading: "Jio, BSNL and landlines",
      blocks: [
        {
          kind: "list",
          items: [
            "Jio mobile, to switch on: Jio's help page points to the MyJio app. Open Profile, Mobile Settings, Service Settings, Call Forwarding, then Voice. Jio says it will not forward to a BSNL number, to your own number or abroad.",
            "Jio mobile, to switch off: use the same screen, or dial *404 for no answer, *406 for busy, *410 for not reachable, *402 for every call, and *413 for all of them.",
            "JioFiberVoice, the home landline: *403* for no answer, *405* for busy, *409* for not reachable and *401* for every call. Jio gives the same off codes as for its mobiles.",
            "BSNL mobile: the BSNL website showed us no page with codes on 23 December 2026. Use the call forwarding menu in your phone's settings, or ask BSNL customer care.",
            "Other landlines and office phone systems: ask whoever runs the line to turn on call divert to the agent's number.",
          ],
        },
        {
          kind: "note",
          title: "Only use a code you looked up yourself",
          text: "A forwarding code sends your calls to whatever number is inside it. If someone calls and asks you to enter one, do not. To see where your calls go now, Vi lists *#21# for every call and *#61#, *#67# and *#62# for the others.",
        },
      ],
    },
    {
      id: "test",
      heading: "How to test it",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "Let it ring", body: "Call your number from another phone and do not answer. The agent should pick up after the ring time." },
            { title: "Decline it", body: "Call again and press decline. The standard treats this as busy. Check that your network does too." },
            { title: "Switch the phone off", body: "Call once more. If your phone still takes the call, look for Wi-Fi calling and turn it off." },
            { title: "Look at the caller's number", body: "Open the call in your account. It should show the phone you called from. On some lines it may show your own business number instead." },
          ],
        },
        {
          kind: "p",
          text: "Our set-up screen fills in the codes and places a test call. If your network hides the caller's number, the agent asks for it:",
        },
        {
          kind: "script",
          caption: "Example of a forwarded call where the caller's number did not come through",
          lines: [
            { who: "Agent", says: "Good evening, Sri Lakshmi Electricals. How can I help?" },
            { who: "Caller", says: "My fan regulator is burnt. Can somebody come tomorrow?" },
            { who: "Agent", says: "I can note that for our electrician. Which number should he call you on?" },
          ],
        },
        {
          kind: "note",
          title: "Use a second phone for your staff",
          text: "When the agent puts a caller through to a person, that phone must not forward to the agent, or the call can come straight back. Our screens refuse a hand-over number that you have told us is forwarded.",
        },
      ],
    },
    {
      id: "cost",
      heading: "What it costs",
      blocks: [
        {
          kind: "table",
          caption: "Who charges for what",
          head: ["Item", "Who charges", "What we know"],
          rows: [
            ["The forwarding service", "Your operator", "Jio says it is free but needs an active plan. The Vi and Airtel pages give no charge for forwarding within India."],
            ["The forwarded part of each call", "Your operator, on your plan", "The mobile standard lets an operator charge you for it. None of the pages say whether an unlimited plan covers it, so ask first."],
            ["The agent's own number", "Us", "{{price.number}}"],
            ["The minutes the agent talks", "Us", "For talk, {{prices}}, counted in 30-second steps"],
          ],
        },
        {
          kind: "p",
          text: "A number from us needs a paid account and a verified business, so forwarding is not part of the free trial.",
        },
        {
          kind: "p",
          text: "Calls the agent makes go out from its own number, not from yours. See [how the receptionist works](/jobs/receptionist) and [how it calls back a missed call](/jobs/missed-call-call-back).",
        },
      ],
    },
  ],
  sources: [
    { label: "Vi, how to activate and deactivate call forwarding, 3 December 2025", href: "https://www.myvi.in/blog/how-to-activate-and-deactivate-call-forwarding-code-on-vi", read: "2026-12-23" },
    { label: "Airtel, what is call forwarding in Airtel", href: "https://www.airtel.in/blog/airtel-app/call-forwarding-in-airtel/", read: "2026-12-23" },
    { label: "Jio help, how to activate call forwarding", href: "https://www.jio.com/help/faq/mobile/services/hd-voice/how-can-i-activate-call-forwarding-service", read: "2026-12-23" },
    { label: "Jio help, how to deactivate call forwarding", href: "https://www.jio.com/help/faq/mobile/services/hd-voice/how-can-i-deactivate-call-forwarding-service/", read: "2026-12-23" },
    { label: "Jio help, call forwarding on a JioFiberVoice number", href: "https://www.jio.com/help/faq/jiofiber/services/jiofibervoice/can-i-activate-call-forwarding-facility-on-my-jiofibervoice-number/", read: "2026-12-23" },
    { label: "ETSI TS 122 030, the standard for codes dialled on a mobile phone, October 2025", href: "https://www.etsi.org/deliver/etsi_ts/122000_122099/122030/19.00.00_60/ts_122030v190000p.pdf", read: "2026-12-23" },
    { label: "ETSI TS 122 082, the standard for call forwarding, May 2024", href: "https://www.etsi.org/deliver/etsi_ts/122000_122099/122082/18.00.01_60/ts_122082v180001p.pdf", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/jobs/receptionist", "/jobs/missed-call-call-back", "/pricing", "/guides/choosing-a-telugu-ai-voice-agent"],
  closing: "Try it on your own phone",
};
