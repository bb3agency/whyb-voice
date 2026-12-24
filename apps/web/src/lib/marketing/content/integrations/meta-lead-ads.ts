import type { IntegrationPageCopy } from "../types";

export const page: IntegrationPageCopy = {
  slug: "meta-lead-ads",
  service: "Meta Lead Ads",
  logo: "meta_cloud",
  does: "Calls people who filled in your form and agreed to a call.",
  group: "leads-in",
  title: "Call Facebook and Instagram lead ads automatically",
  description:
    "What it takes for a phone agent to call Facebook and Instagram form leads: a Meta app, a consent question, our part of the set-up, and the 30-minute rule.",
  heading: "Call Facebook and Instagram leads",
  answer:
    "Your agent calls people who fill in your lead form, if the form asks whether you may call and they say yes. Talk to us before you spend on ads.",
  sections: [
    {
      id: "talk-first",
      heading: "Talk to us before the ad",
      blocks: [
        {
          kind: "p",
          text: "When someone submits a lead form, Meta sends a short notice. [Meta's guide](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-leadgen/) shows that it holds IDs for the lead, the page, the form and the ad. The name, number and answers are fetched afterwards with a key for your Facebook page.",
        },
        {
          kind: "p",
          text: "We attach that page key for your account. Until then your screen says Lead answers are not collected yet. The notices are kept and we can fetch those leads later, but they are not called automatically.",
        },
      ],
    },
    {
      id: "consent",
      heading: "Who gets a call",
      blocks: [
        {
          kind: "p",
          text: "Add your own question to the form, such as: May we call you about this? Then type the name of that question in the Consent box of the lead source.",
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
          kind: "p",
          text: "Keep the choices to plain Yes and No. A longer choice, such as Yes please call me, will not match.",
        },
        {
          kind: "note",
          title: "Do not use the disclaimer tick box",
          text: "Meta keeps those ticks apart from the normal answers, and we read only the normal answers. A tick there will not lead to a call.",
        },
      ],
    },
    {
      id: "steps",
      heading: "How to set it up",
      blocks: [
        {
          kind: "steps",
          items: [
            { title: "You: have a Meta app", body: "Lead notices are sent through an app in your own Meta developer account. Your ad agency may have one already." },
            { title: "You: add the source", body: "Go to Lead sources & hours, press Add source and choose Meta Lead Ads. Paste the App Secret, which Meta keeps under App settings, Basic." },
            { title: "You: copy two values into Meta", body: "Open Meta setup and recovery from the source's menu. Put its Callback URL and Verify token into the webhook screen of your app, for the Page object, and subscribe to leadgen." },
            { title: "You: connect the page to the app", body: "Meta sends notices only for a page that has the app installed. The person doing this needs advertising rights on the page." },
            { title: "We: attach the page key", body: "Tell us the page. We add the key that lets us read the answers." },
            { title: "Together: one trial form", body: "Fill in your own form and watch Recent deliveries for it." },
          ],
        },
      ],
    },
    {
      id: "thirty-minutes",
      heading: "The 30-minute rule",
      blocks: [
        {
          kind: "p",
          text: "A reply is called only if it reaches us within half an hour of the person pressing submit. A later one is saved with the reason beside it, and your team can decide.",
        },
        {
          kind: "p",
          text: "Calls go out only in your calling hours, between 9 am and 9 pm. A lead that arrives on time but after hours follows your choice: call at opening, some hours after, the next day, or hold.",
        },
      ],
    },
    {
      id: "reach",
      heading: "What we read",
      blocks: [
        {
          kind: "list",
          items: [
            "We read the answers given on your lead forms, for the page you connected.",
            "We do not post, reply to comments, read Messenger or Instagram messages, or touch your budget.",
            "We do not tell Meta how a call went, so your ads are not adjusted by call results.",
          ],
        },
      ],
    },
    {
      id: "stops",
      heading: "If it stops working",
      blocks: [
        {
          kind: "p",
          text: "The page key can stop working, for example when the person who gave it leaves your page. New notices are still kept, but answers are not read until the key is replaced. If you change your App Secret in Meta, update it on the source too.",
        },
        {
          kind: "p",
          text: "A form on your own site is simpler to connect: see [website forms](/integrations/website-forms).",
        },
      ],
    },
  ],
  sources: [
    { label: "Meta for Developers, Webhooks for Leadgen", href: "https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-leadgen/", read: "2026-12-23" },
    { label: "Meta for Developers, Retrieving lead ads answers", href: "https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving/", read: "2026-12-23" },
  ],
  published: "2026-12-23",
  updated: "2026-12-24",
  related: ["/integrations/website-forms", "/jobs/lead-call", "/integrations/whatsapp"],
  closing: "Connect Meta Lead Ads",
};
