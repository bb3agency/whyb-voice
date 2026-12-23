import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "meta-lead-ads",
  service: "Meta Lead Ads",
  logo: "meta_cloud",
  does: "Takes Facebook and Instagram lead forms, and calls the people who agreed to a call.",
  group: "leads-in",
  title: "Call Facebook and Instagram lead ads automatically",
  description:
    "What it takes for a phone agent to call Facebook and Instagram form leads: a Meta app, a consent question, our part of the set-up, and the 30-minute rule.",
  heading: "Facebook and Instagram lead forms, followed by a phone call",
  answer:
    "Yes, a phone agent can call people who fill in your Facebook or Instagram lead form, if the form asks whether you may call and they say yes. Talk to us before you spend on ads: reading the answers needs a step that we do with you, and until it is done nobody is called.",
  sections: [
    {
      id: "talk-first",
      heading: "Why you should speak to us before the ad runs",
      blocks: [
        {
          kind: "p",
          text: "When somebody submits a lead form, Meta sends out a short notice. [Meta's own guide](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-leadgen/) shows what is in it: an ID for the lead, the page, the form and the ad. The name, number and answers are not there. They must be fetched afterwards with a key for your Facebook page.",
        },
        {
          kind: "p",
          text: "You can set up the notice yourself. The page key is attached by us, for your account. Until that is in place your screen says Lead answers are not collected yet. The notices are kept, and we can fetch those leads later, but by then the person has gone cold and will not be rung automatically. So do this before the ad, not after.",
        },
      ],
    },
    {
      id: "consent",
      heading: "The form must ask if you may call",
      blocks: [
        {
          kind: "p",
          text: "Filling in a form is interest. It is not the same as agreeing to a phone call from an AI agent, and we do not treat it that way. Add a question of your own to the form, such as: May we call you about this? Then tell us the name of that question, in the Consent box of the lead source.",
        },
        {
          kind: "table",
          caption: "What we do with each kind of reply",
          head: ["The person's form", "Saved as a lead", "Called"],
          rows: [
            ["Said yes to the call question, sent just now", "Yes", "Yes"],
            ["Said no, or left it empty", "Yes", "No"],
            ["Form has no such question", "Yes", "No"],
            ["Said yes, but it reached us over 30 minutes later", "Yes", "No"],
          ],
        },
        {
          kind: "note",
          title: "Use a question, not the disclaimer tick box",
          text: "Meta also lets you add optional tick boxes under a disclaimer. Meta keeps those replies apart from the normal answers, and we read only the normal answers. A tick there will not lead to a call.",
        },
        {
          kind: "p",
          text: "The reply has to read as yes, true, 1 or on. If your choices are longer sentences, such as Yes please call me, it will not match. Keep the choices to plain Yes and No.",
        },
      ],
    },
    {
      id: "steps",
      heading: "The set-up, and who does which part",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "You: have a Meta app", body: "Lead notices are sent through an app in your own Meta developer account. If an agency runs your ads, they may have one already." },
            { title: "You: add the source", body: "In WHYB Voice go to Lead sources & hours, press Add source and choose Meta Lead Ads. Paste the App Secret, which Meta keeps under App settings, Basic." },
            { title: "You: copy two values into Meta", body: "Open Meta setup and recovery from the source's menu. It shows a Callback URL and a Verify token. Put both into the webhook screen of your app, for the Page object, and subscribe to leadgen." },
            { title: "You: connect the page to the app", body: "Meta sends notices only for a page that has the app installed. The person doing this needs advertising rights on the page." },
            { title: "We: attach the page key", body: "Tell us the page. We add the key that lets us read the answers." },
            { title: "Together: one trial form", body: "Fill in your own form and watch Recent deliveries. The first real delivery is the proof that it works, not the filled-in screen." },
          ],
        },
      ],
    },
    {
      id: "thirty-minutes",
      heading: "Thirty minutes, then the call is yours to make",
      blocks: [
        {
          kind: "p",
          text: "A lead ad reply is called only if it reaches us within half an hour of the person pressing submit. People tap these forms while scrolling. An hour later many have forgotten the ad, and a call feels like it came from nowhere. A reply that comes later is saved with the reason beside it, and your team can decide.",
        },
        {
          kind: "p",
          text: "Your ads run all night but calls do not. Outside your calling hours, which always sit between 9 am and 9 pm, a lead that arrived on time follows the choice you made for after hours: call at opening, some hours after, the next day, or hold.",
        },
        {
          kind: "script",
          caption: "An example call for a coaching centre in Guntur",
          lines: [
            { who: "Agent", says: "Hello Anitha, this is the AI assistant of Vidya Coaching. You just filled in our form on Instagram about the bank exam batch, and said we may call." },
            { who: "Anitha", says: "Yes, what are the timings?" },
            { who: "Agent", says: "There is a morning batch at seven and an evening batch at six. Which one would fit you?" },
            { who: "Anitha", says: "Evening. I am working." },
            { who: "Agent", says: "Good. Shall I note you for a free demo class this week?" },
          ],
        },
      ],
    },
    {
      id: "reach",
      heading: "What we read, and what stays in Meta",
      blocks: [
        {
          kind: "list",
          items: [
            "We read the answers given on your lead forms, for the page you connected.",
            "We do not post, reply to comments, read Messenger or Instagram messages, or touch your budget.",
            "We do not tell Meta how a call went, so your ads are not adjusted by call results.",
            "Each notice is checked against your App Secret. One that fails the check is turned away.",
            "The same lead sent twice makes one lead and one call.",
          ],
        },
        {
          kind: "p",
          text: "If the page key stops working, for example because the person who gave it left your page, new notices are still kept but answers are not read until it is replaced. Changed your App Secret in Meta? Update it on the source too, or Meta's notices will not match.",
        },
        {
          kind: "p",
          text: "If this is more than you want to take on, a form on your own site is simpler to connect: see [website forms](/integrations/website-forms). For a few replies a day, ringing each one yourself is a fair choice as well.",
        },
      ],
    },
  ],
  sources: [
    { label: "Meta for Developers, Webhooks for Leadgen", href: "https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-leadgen/", read: "2026-12-23" },
    { label: "Meta for Developers, Retrieving lead ads answers", href: "https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving/", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-23",
  related: ["/integrations/website-forms", "/jobs/lead-call", "/integrations/whatsapp"],
  closing: "Planning an ad? Speak to us before it goes live",
};
