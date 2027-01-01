import type { LegalDocument } from "./types";

/**
 * One published category of sub-processor, defined once so the rendered table, the names
 * the page may print, and the coverage guard all read the same rows.
 *
 * `key` is the identifier `docs/legal/SUBPROCESSOR-REGISTER.md` files each named vendor
 * under, and `scripts/check_subprocessor_coverage.py` holds the two together: every vendor
 * the code can reach must be in that register, its category must be a `key` here, and every
 * key here must have at least one vendor behind it. `named` is the short list of companies
 * this page MAY print, and only those; the register marks the same rows "Named publicly".
 */
interface CategoryRow {
  readonly key: string;
  readonly category: string;
  readonly named: readonly string[];
  readonly does: string;
  readonly receives: string;
  readonly location: string;
  readonly status: string;
}

/**
 * The categories, and the one place the public vendor picture exists.
 *
 * ## Why categories and not names (D-679)
 *
 * WHYB Voice does not name its telephony or voice providers publicly. The founder chose the model a competitor already
 * publishes (app.outpero.com/security, read 6 Oct 2026): a table of CATEGORIES, and a named
 * list on request. The named list lives in `docs/legal/SUBPROCESSOR-REGISTER.md`, which is
 * never rendered; the per-vendor evidence classes this header used to carry moved there with
 * it.
 *
 * ## What moving to categories must NOT do
 *
 * Remove a fact. Every disclosure the named rows made is still here, reworded about the
 * category: that call audio and transcripts may leave India; the extraction
 * provider's retention figures; that providers do not train on personal data (D-1323,
 * `privacy.ts` point 3);
 * the call recording and our 90-day copy; the language model's United States region;
 * and every NOT VERIFIED location. Where one category holds companies in different states,
 * the cell says which state each is in without naming it. A category that merges two
 * companies' positions must never borrow the better one for both.
 *
 * Names are printed only where naming is unavoidable and harmless to the white label:
 * the payment gateway a client pays through, and services a client connects to its own
 * account itself (so the client necessarily knows the counterparty).
 *
 * ## The `status` column is load-bearing
 *
 * Production runs our own call loop (`ENGINE=pipecat`, D-1125). Each row says which state its
 * companies are in — in the running path, configured but off, selected only if the client
 * turns it on, a contingency nobody has selected, or a former company that may still hold
 * what it received. A former row stays until that company's deletion is recorded
 * (`runbooks/processor-erasure.md` §6), because leaving the list earlier would tell a
 * client its copy is gone before anyone knows it is.
 */
export const SUBPROCESSOR_CATEGORIES: readonly CategoryRow[] = [
  {
    key: "telephony",
    category: "Telephony",
    named: [],
    does:
      "The calling numbers and the phone line. A phone carrier where we hold an account " +
      "rents the numbers in your business's name, places and answers the calls, and " +
      "passes their sound to the program that runs the call (the next row). It also " +
      "turns what callers say into text while the call goes on, so that the agent can " +
      "answer, and speaks some voices of the cheaper of our two voice qualities (the " +
      "text-to-speech row).",
    receives:
      "The caller's and the called number, when each call happened and how long it lasted, " +
      "and the sound of the call as it carries it. To rent a number in a business's own name: " +
      "the business's legal name, its GST number and its registration or GST certificate. For " +
      "its speech work: the sound of the caller's side of the call and the words it " +
      "recognises in it, and the words an agent on one of its voices speaks, as text. We do " +
      "not ask the carrier to record.",
    location:
      "The carrier we use says in its published documentation that it offers Indian numbers " +
      "only on accounts kept in its India data region, so an account that rents them, as ours " +
      "does, is kept there. Where it keeps its own call records beyond that has not been " +
      "verified. Its documentation says its speech-to-text runs in India and in the United " +
      "States, and does not say where it turns text into speech.",
    status:
      "Core: every call is carried by this carrier. It also hears callers and speaks for " +
      "agents; section 3.4 says what its terms permit.",
  },
  {
    key: "voice-platform",
    category: "Voice platform",
    named: [],
    does:
      "Runs the call. Calls are run by our own call program, which answers, listens, thinks, " +
      "speaks and records with services on our own accounts: the phone carrier (the row " +
      "above) turns what the caller says into text, a speech company does so when the carrier " +
      "cannot and speaks the cheaper of our two voice qualities except for the carrier's own " +
      "voices, a language-model provider's model answers (the language-model row), and a " +
      "separate voice-synthesis company speaks the dearer quality (the text-to-speech row). " +
      "The program runs on our own application server (the hosting row) or on a cloud service " +
      "built for such programs, in that service's Mumbai region.",
    receives:
      "The phone carrier receives the caller's live audio to turn it into text, and the " +
      "speech company receives it when the carrier cannot. The language-model provider " +
      "receives the words of the conversation, the agent's instructions, the passages of your " +
      "knowledge the agent looks up during the call and, where the account has switched " +
      "caller continuity on, a short note of what a returning caller said before. Our program " +
      "holds the call in memory while it lasts and writes nothing said on a call to its logs; " +
      "where it runs on the cloud service, that service holds the call in memory too. The " +
      "program records the call straight into our own storage, where we keep the recording " +
      "for 90 days.",
    location:
      "Our program: our own application server (the hosting row), or the cloud service's " +
      "Mumbai region. The phone carrier's speech-to-text runs in India and in the United " +
      "States, by its own documentation. The speech company is an Indian company whose " +
      "published policy allows processing outside India (section 3.4), and the language-model " +
      "provider lets us choose no region, so the sound and the words of a call should be " +
      "assumed to leave India while the call lasts. Where the cloud service keeps its own " +
      "logs has not been established.",
    status:
      "Core: every call runs on our program. The cloud service runs our call program now, in " +
      "its Mumbai region. If we move the program to our own server, it stands in when that " +
      "server cannot run it. No data processing agreement is in place with the carrier or the " +
      "cloud service (section 3.7).",
  },
  {
    key: "former-voice-platform",
    category: "Former voice platform",
    named: [],
    does:
      "Ran the whole call until calls moved to our own program: it answered and placed the " +
      "calls on numbers it rented to us, " +
      "recognised speech, ran the language model, spoke and recorded. It runs no calls " +
      "now and receives nothing new.",
    receives:
      "Nothing now. It holds what it received for the calls it ran until it deletes it: " +
      "the recordings, transcripts, summaries and collected details of those calls, the " +
      "caller's and called numbers, the agents' instructions and knowledge, and the voices " +
      "our own staff made on it from a consenting speaker's recording — one of our staff " +
      "or someone we engage, never one of your callers.",
    location:
      "Its published privacy policy says it stores data with a " +
      "cloud provider in India, and that its language-model step may be processed outside " +
      "India by the model providers it uses; it told us in writing that " +
      "it processes and stores in India, which we report as its statement and not as a " +
      "commitment we hold.",
    status:
      "Former. It may still hold the records of the calls it ran until it deletes them. We set " +
      "it to keep each client's calls for no longer than that " +
      "client's own recording and transcript periods, capped by its plan, and asked it to " +
      "delete a call's content when our period for that call ended or an erasure reached " +
      "it, while it ran calls for us. We record its copy as deleted only once it confirms " +
      "the deletion in writing, and this row leaves the list when that is recorded for " +
      "everything it holds for us (section 3.7).",
  },
  {
    key: "post-call-extraction",
    category: "Post-call extraction",
    named: [],
    does:
      "The first pass that reads the transcript after a call and pulls the client's " +
      "fields out of it. The same company is the in-app assistant's standby in the " +
      "language-model row. It also hears a call when the phone carrier cannot, and " +
      "speaks the cheaper voice quality except for the carrier's own voices (the " +
      "voice-platform and text-to-speech rows).",
    receives:
      "The raw, unredacted transcript. This is the one path that must see raw text: a " +
      "callback-number field needs the actual digits. As the assistant's standby it " +
      "receives only the assistant conversation's text, with phone numbers, email " +
      "addresses and identity numbers replaced by markers — never a file a user " +
      "attached and never anything the assistant read in the client's account.",
    location:
      "An Indian company, and not India for the data. Its published privacy policy " +
      "states that personal data may be transferred to and processed in countries " +
      "outside India, and names United States cloud infrastructure and analytics " +
      "providers, European Union model and security vendors, and other jurisdictions as " +
      "necessary to provide the service — with EU Standard Contractual Clauses, adequacy " +
      "decisions and data-processing agreements as the safeguards. Its India-storage " +
      "commitments cover voice biometric data in its content-studio product and payment " +
      "data, not the ordinary API traffic our service generates. So the transcript may be " +
      "processed outside India on this leg.",
    status:
      "Core. Section 3.4 sets out what its own terms permit it to do with what it " +
      "receives.",
  },
  {
    key: "text-to-speech",
    category: "Text-to-speech",
    named: [],
    does:
      "Turns what an agent says into speech during the call. The cheaper of the two " +
      "voice qualities is spoken by the speech company that also reads the transcript " +
      "(the post-call row) or, on some voices, by the phone carrier (the telephony " +
      "row), and the dearer one by a separate voice-synthesis company. All are on our " +
      "own accounts, and the program that runs the call sends them the agent's words. " +
      "If the carrier's voice fails during a call, the speech company speaks for it.",
    receives:
      "The words the agent speaks, sent as text while it speaks them — which can " +
      "include personal data the caller has given, such as their name or the details of " +
      "an order, wherever the agent says it back. The voice-synthesis company receives " +
      "nothing else. Not the caller's own audio, not the transcript of what the caller " +
      "said, not the recording, and nothing from your dashboard. The phone carrier and " +
      "the speech company also hear callers, as the voice-platform row says. The " +
      "voice-synthesis company also holds one voice clone that our own staff made from " +
      "a staff member's own voice, recorded with that person's written consent, which " +
      "we offer to clients as one of the voices they can choose: it is not a caller's " +
      "or a client's voice, and no client data goes into it.",
    location:
      "The cheaper quality: an Indian company whose published policy allows processing " +
      "outside India (section 3.4) or, on some voices, the phone carrier, whose " +
      "documentation does not say where it turns text into speech. The dearer quality: " +
      "not verified, and we would rather say so than name a country. The company's own " +
      "pages cannot be read from our build environment; what we hold is a reading of " +
      "them relayed to us, which records no data-residency commitment and no region we " +
      "could ask for, and records that its published privacy policy says its services " +
      "“are designed for users in the United States only and are not intended for users " +
      "located outside the United States” — a statement about who the service is for " +
      "rather than where data is processed. Assume processing outside India.",
    status:
      "Core for the cheaper quality: the words of every agent on it go to the speech " +
      "company, or to the phone carrier for an agent on one of its voices. Enabled for the " +
      "dearer quality, on paid and trial accounts alike: " +
      "whenever an agent on that quality speaks on a call, its words go to this " +
      "company. Section 3.6 is what a client should read before choosing the dearer " +
      "quality.",
  },
  {
    key: "language-models",
    category: "Language models",
    named: [],
    does:
      "The model that answers callers, which the voice-platform row describes for the call, " +
      "and the in-app assistant a client's own people open from their dashboard both run on " +
      "our own account with one provider. The same provider also writes agents' training and " +
      "scripts, and runs the hourly job that distils durable business facts out of past " +
      "assistant conversations. It serves the assistant only while we hold a recorded " +
      "confirmation that our account is on a plan under which it does not train on what is " +
      "submitted. The post-call extraction company is the assistant's standby if the provider " +
      "cannot answer; there it answers in prose only, is given none of the assistant's " +
      "look-up tools, cannot read a client's leads, calls or campaigns, and cannot fill in a " +
      "form or propose a change.",
    receives:
      "On a call, the provider receives what the voice-platform row describes. If you add a " +
      "photo or a scanned page of a list of people to a campaign, it also reads the names, " +
      "numbers and other details on it. It also reads what you tell us about your business, " +
      "and the files, web pages and websites you add, to say them in short and to write your " +
      "agents' training and scripts. Phone numbers and email addresses in that text are " +
      "masked first, except in what you type for the assistant to learn and in the " +
      "instructions you give for a campaign or an agent; a photo or scanned page is read as " +
      "it is. From the in-app assistant, nothing from a client's account while its account " +
      "owner has the assistant turned off. While it is on, unmasked: what the client's users " +
      "type; the files they attach to a question (pictures, PDFs and the text found in them, " +
      "and the text of text, CSV, Word, Excel and PowerPoint files); and what the assistant " +
      "reads in that client's own account to answer them — leads and contacts with their " +
      "phone numbers and contact details, calls with their full transcripts and summaries, " +
      "campaign and agent names, counts, and the client's own knowledge content (section " +
      "3.5). The provider receives all of it; the standby receives only masked conversation " +
      "text (the post-call extraction row). Neither receives the recording.",
    location:
      "Outside India. The provider's developer service names no region we can request, so we " +
      "cannot pin where it processes and do not claim to. Because it answers every caller and " +
      "the in-app assistant, the words of every call, what a client's user types into the " +
      "assistant and what it looks up to answer are processed in that unpinned place.",
    status:
      "Core: its model answers every caller and the in-app assistant. Our account with it is " +
      "a paid one, and its published terms for its paid service say it does not use prompts, " +
      "files or responses to improve its products, and keeps them for a limited time only to " +
      "detect misuse of its service.",
  },
  {
    key: "hosting",
    category: "Cloud hosting and database",
    named: [],
    does:
      "Runs the application, the background workers and the PostgreSQL database, and our " +
      "call program unless it runs on the cloud service in the voice-platform row.",
    receives:
      "Everything held in the database: phone numbers, transcripts, summaries, lead " +
      "records, account data. Where our call program runs on it, each call while it " +
      "lasts.",
    location:
      "{{PRIMARY_HOSTING_LOCATION}}.",
    status: "Core.",
  },
  {
    key: "object-storage",
    category: "Object storage and backups",
    named: [],
    does: "Stores files outside the database, including the database's own backups.",
    receives:
      "Call recordings, exports, the archived raw call documents, the bodies delivered " +
      "to client CRMs, database backup segments, and the files a client's user attaches " +
      "to the in-app assistant, kept privately until the conversation ends and 30 days at " +
      "most.",
    location:
      "Outside India. We ask the provider to place the bucket in its Asia-Pacific region. " +
      "That is a preference it honours where it can and not a residency commitment — it " +
      "guarantees a jurisdiction only for the European Union, the United States, and " +
      "United States government workloads, and offers no India-only jurisdiction — so " +
      "this data is stored outside India and may be stored outside Asia. We do not name a " +
      "city: the provider documents this region only as Asia-Pacific and does not publish " +
      "which datacentre serves it.",
    status: "Core.",
  },
  {
    key: "edge-network",
    category: "Website edge network",
    named: [],
    does: "Sits in front of the site: TLS, caching and protection against attack.",
    receives: "Every HTTP request, including IP addresses.",
    location: "Global.",
    status: "Core.",
  },
  {
    key: "email",
    category: "Email delivery",
    named: [],
    does: "Transactional email: lead alerts and account notices to a client, and operator alerts.",
    receives:
      "The recipient's email address; in a lead alert or a daily summary, the lead's name and " +
      "phone number and the call summary. Operator alerts carry identifiers only.",
    location: "United States.",
    status: "Core. An SMTP server of your own choosing is the alternative and is selectable.",
  },
  {
    key: "monitoring",
    category: "Error monitoring and tracing",
    named: [],
    does:
      "Error and performance monitoring for our own services, and performance traces — " +
      "which request went where and how long each step took — when a deployment is set " +
      "to send them to a tracing collector. No company is chosen for the collector: its " +
      "address is a setting, and it can be a service of ours on our own host or a " +
      "monitoring vendor's.",
    receives:
      "Error reports, timing spans and identifiers. Personal data is stripped before " +
      "anything leaves the process: the redaction pair backs the log formatter, the " +
      "error-reporting hook and breadcrumbs, and traces are redacted at the exporter " +
      "rather than at each call site.",
    location:
      "The error-monitoring provider is operated from outside India. The tracing " +
      "collector is wherever it is configured to run, and nothing is configured.",
    status:
      "Configured, not enabled. Error monitoring activates only when its address is set; " +
      "with no collector address there is no tracing at all. If a monitoring vendor is " +
      "ever chosen for tracing, that is a change notified under clause 5 of the Data " +
      "Processing Addendum.",
  },
  {
    key: "payments",
    category: "Payments — Razorpay",
    named: ["Razorpay"],
    does:
      "Card, UPI and netbanking payments for self-serve top-ups, automatic top-ups on a " +
      "UPI Autopay or card approval the client gives, refunds, and chargeback handling.",
    receives:
      "Payer contact details and payment metadata; for automatic top-ups, the approving " +
      "member's name, email and mobile number. Card numbers and UPI details never reach us: " +
      "we keep only the payment provider's customer and approval references.",
    location: "India.",
    status: "Configured, not enabled. No merchant account has been confirmed.",
  },
  {
    key: "identity-verification",
    category: "Identity verification",
    named: [],
    does:
      "Verifies a client business owner's Aadhaar or PAN through DigiLocker, when the " +
      "client chooses that route instead of a manual review.",
    receives:
      "The owner's DigiLocker sign-in happens on the provider's page. We receive the " +
      "record the owner chose and the provider's reference. The record can include the " +
      "date of birth, gender, address and contact details, a photo link and, for a PAN, " +
      "the full number; we read it in memory and keep only the name on it, a masked " +
      "Aadhaar or PAN and the reference. We store no document or image from this route.",
    location: "An Indian company; where it processes is not yet confirmed in writing.",
    status:
      "Configured, not enabled. It activates only when the provider's credentials are " +
      "set; until then a client verifies by manual review. Where an owner verifies with " +
      "DigiLocker, the answer comes from the Government of India (National e-Governance " +
      "Division), which is not our sub-processor.",
  },
  {
    key: "knowledge-search",
    category: "Knowledge search",
    named: [],
    does:
      "Finds the passage that answers a question, in the knowledge a client publishes and in " +
      "the client's own calls and leads, for agents on calls, the in-app assistant and the " +
      "dashboard search. The search runs in our own database (the hosting row). The " +
      "language-model provider turns each passage and each question into numbers that the " +
      "search compares.",
    receives:
      "The language-model provider receives the text of those passages and questions. Never " +
      "the call audio and never a recording.",
    location: "As the language-model row.",
    status: "Core. No separate search company stores any of it.",
  },
  {
    key: "live-information",
    category: "Live information on calls",
    named: [],
    does:
      "When a caller asks for a public fact, such as a market rate, a festival date or the " +
      "weather, and the business has switched this on for that agent, it is looked up while " +
      "the caller waits. One company searches the web; another gives the weather.",
    receives:
      "One question in plain English and a town or district, written by the agent. A question " +
      "holding a phone number, an email address, the name we have for the caller or the " +
      "business's name is not sent. A name the caller says for the first time on that call is " +
      "not recognised, so it could be. Never audio, a transcript or a recording.",
    location:
      "The search company is in the United States and says it keeps questions for up to 90 " +
      "days. For the weather company this has not been verified.",
    status:
      "Configured, not enabled. It is switched on only after clients have had their 30 days' " +
      "notice, and then only for agents whose owner switches it on.",
  },
  {
    key: "messaging",
    category: "WhatsApp messaging — Meta, AiSensy, Interakt",
    named: ["Meta", "AiSensy", "Interakt"],
    does:
      "Sends a WhatsApp message to a lead using an approved template — as a post-call " +
      "follow-up, or as an action the agent triggers during the call. Meta's WhatsApp " +
      "Business service directly, or AiSensy or Interakt as alternative WhatsApp Business " +
      "Solution Providers carrying the in-call action on your behalf. When you switch it on, " +
      "WHYB Voice also sends the people you choose to take calls a WhatsApp message from its " +
      "own number, through Meta, about a caller being put through to them: the caller's name, " +
      "number and the reason for the call.",
    receives:
      "The recipient's phone number and the template's variables — whatever your action " +
      "was configured to fill them with. Never the recording or the transcript.",
    location:
      "Meta: global. AiSensy and Interakt: not verified, and we would rather say so than " +
      "name a country — neither company's documentation could be read from our build " +
      "environment. If you are choosing one of them, ask them directly, and ask us to " +
      "fill this in.",
    status:
      "Configured, not enabled for the post-call follow-up: no messaging provider has " +
      "been chosen for it and the code refuses to send until one is. The in-call action " +
      "is client-enabled — it runs on a credential you supply for your own account with " +
      "the provider you choose. Either way a separate, recorded messaging opt-in is " +
      "required for every recipient, and consent to be called never satisfies it. The message " +
      "to your own team is sent only while you have it switched on, and only to people you have " +
      "told us agreed to it.",
  },
  {
    key: "client-integrations",
    category: "Integrations you connect — Google, Meta, Zoho, HubSpot, Razorpay",
    named: ["Google", "Meta", "Zoho", "HubSpot", "Razorpay"],
    does:
      "Services you connect to your own account, which act only on your instruction and " +
      "under your own terms with each company — they are your processors, not ours: Google " +
      "Sheets (writes each new lead, or a caller's answers, into a sheet you own, " +
      "looks a caller up in it, and reads the list of people you choose from it), Google " +
      "Calendar (reads free time, bookings and events that have a phone number on a calendar you own, " +
      "adds bookings to it, and changes or removes the ones booked here), Zoho CRM and HubSpot (look a caller up by their " +
      "number and create or update their record), Razorpay (creates a payment link on " +
      "your own Razorpay account, paid to you, which your agent sends on your WhatsApp), " +
      "and Meta Lead Ads (retrieves the answers a person submitted on your Facebook or " +
      "Instagram lead form, so the agent can call them back). None of them is a model " +
      "request. Your own API, if you connect one, is the same: called with the caller's " +
      "number and the values you configured, from our servers.",
    receives:
      "Sheets: the lead's fields, including name and — depending on the option you choose " +
      "— the phone number in raw or masked form, or the answers your action collects. " +
      "Calendar: the event's start and end time, its title, and the caller's " +
      "number in its description. Zoho CRM and HubSpot: the caller's number and the " +
      "fields your action fills. Razorpay: the amount, your description and the caller's " +
      "number. Lead Ads: the lead form answers, including name and phone number. Never " +
      "the recording or the transcript.",
    location: "Global.",
    status:
      "Client-enabled. Sheets is reached through the Google account you connect, and only " +
      "the spreadsheets you choose in Google's file picker; disconnecting it in WHYB Voice " +
      "or in your Google account withdraws access. Lead Ads works per lead source, only " +
      "where you have supplied the access token for your own Page. Zoho CRM and HubSpot likewise reach only an account " +
      "you connect yourself by signing in, and disconnecting revokes the access (HubSpot: " +
      "uninstall the app in HubSpot as well). Razorpay uses the API keys you give us for " +
      "your own account, sealed and never shown again. Only the account owner can connect " +
      "any of them.",
  },
];

/**
 * The company names this page may print, derived from `SUBPROCESSOR_CATEGORIES`. Every
 * other sub-processor is unnamed here and listed in the internal register.
 */
export const PUBLICLY_NAMED_SUBPROCESSORS: readonly string[] = [
  ...new Set(SUBPROCESSOR_CATEGORIES.flatMap((row) => row.named)),
];

export const SUBPROCESSORS: LegalDocument = {
  slug: "subprocessors",
  title: "Sub-processors",
  shortTitle: "Sub-processors",
  summary:
    "Every category of third party that processes personal data on our behalf, what " +
    "reaches it, and where it is processed. A named list is available on request.",
  appliesTo:
    "Clients assessing WHYB Voice, and anyone reading the Privacy Policy or the Data " +
    "Processing Addendum — both of which incorporate this page.",
  sections: [
    {
      id: "how-to-read",
      heading: "1. How to read this page",
      blocks: [
        {
          kind: "para",
          text:
            "A sub-processor is a third party — a company or an individual — that we " +
            "engage to process personal data as part of delivering the service. Under " +
            "clause 5 of the Data Processing Addendum, this page and the named list " +
            "described in section 4 are the authorised list, and they are what we notify " +
            "changes against.",
        },
        {
          kind: "para",
          text:
            "Sub-processors are listed here by category. Each row describes every company " +
            "we use in that category: what it does, what reaches it, where it processes, " +
            "and its status. Where the companies in one category differ — one live and " +
            "one switched off, or one whose location we know and one whose location we " +
            "do not — the row says so rather than giving the better answer for both. We " +
            "name a company only where you pay it or connect it to your own account " +
            "yourself. The names of the rest are available on request (section 4).",
        },
        {
          kind: "callout",
          tone: "warning",
          title: "What is running, and what is only configured",
          text:
            "The service runs its calls on our own call program, " +
            "described in section 2. This page describes the system as built and " +
            "configured, including parts that are not in use, because a buyer needs the " +
            "whole picture before they sign. The Status column tells you which is which, " +
            "and every entry marked otherwise than Core is one that only starts " +
            "processing when a specific decision is taken — by us or by you.",
        },
        {
          kind: "definitions",
          items: [
            {
              term: "Core",
              detail:
                "In the path for every client. Data reaches this category as soon as the " +
                "service runs at all.",
            },
            {
              term: "Client-enabled",
              detail:
                "Only processes data if you switch the corresponding feature on in your " +
                "own account. If you never connect it, it never sees anything of yours.",
            },
            {
              term: "Configured, not enabled",
              detail:
                "The integration exists in the product and is switched off. It refuses " +
                "to send rather than silently working, and turning it on is a deliberate " +
                "act.",
            },
            {
              term: "Former",
              detail:
                "No longer used, and nothing new is sent to it. It may still hold what it received " +
                "until it deletes it, and the row says what and how we follow it up. It " +
                "leaves this page when its deletion is recorded.",
            },
            {
              term: "Contingency",
              detail:
                "An alternative kept ready in case the primary choice fails. Nothing has " +
                "been sent to it and no account exists. If one is ever adopted, that is a " +
                "change notified under clause 5 of the Data Processing Addendum.",
            },
          ],
        },
        {
          kind: "callout",
          tone: "note",
          title: "Some Location cells say \"not verified\", and that is the honest answer",
          text:
            "The Location column says where the companies in a category process the data " +
            "they receive. Where we have read a company's own published position, it says " +
            "so; where a person confirms it by hand against a console rather than a build " +
            "check, the row says that too, and section 3.2 explains which. Some cells say " +
            "\"not verified\". That is not an oversight we forgot to fill in: those are " +
            "companies nobody here has been able to confirm, on a page whose only job is " +
            "telling you where data goes, and inventing a plausible country would be " +
            "worse than the gap. Every one of them is switched off or reached only " +
            "through a choice made for your account, so nothing reaches it unless " +
            "somebody decides it does. The one in use is the dearer voice quality's " +
            "company, which receives an agent's words once that agent is put on that " +
            "quality — and section 3.6 says what we do know about it and what we still " +
            "do not.",
        },
      ],
    },
    {
      id: "register",
      heading: "2. The categories",
      blocks: [
        {
          kind: "table",
          caption: "Sub-processor categories, the data each receives, and where it is processed",
          columns: [
            "Category",
            "What it does for us",
            "Personal data it receives",
            "Location",
            "Status",
          ],
          rows: SUBPROCESSOR_CATEGORIES.map((row) => [
            row.category,
            row.does,
            row.receives,
            row.location,
            row.status,
          ]),
        },
      ],
    },
    {
      id: "cautions",
      heading: "3. Seven things a careful reader should know",
      subsections: [
        {
          id: "call-residency",
          heading: "3.1 Where the call is handled, and why that is not India",
          blocks: [
            {
              kind: "callout",
              tone: "warning",
              title: "Assume the call itself may be handled outside India",
              text:
                "Our program runs on our own application server or in the cloud service's " +
                "Mumbai region. The phone carrier and the speech company that hear callers, " +
                "and the provider whose model answers, may process outside India, and on the " +
                "dearer voice quality the agent's words also go to a voice-synthesis company " +
                "whose location we have not verified (section 3.6). So a client should not " +
                "assume that the live audio of their calls, or the words of the conversation, " +
                "stay in India while the call is happening. The recording goes from our " +
                "program to our own storage.",
            },
            {
              kind: "para",
              text:
                "The first-extraction work after every call, most voices of the cheaper " +
                "quality and the hearing the phone carrier cannot do are with an Indian " +
                "company. It does not follow that they stay in India. That company's own " +
                "published privacy policy permits it to transfer personal data to and process " +
                "it in countries outside India, including on United States cloud " +
                "infrastructure and with European Union model and security vendors; section " +
                "3.4 sets that out with what its terms allow it to do with the data. The " +
                "language model is not in India either: the model that answers callers and " +
                "the in-app assistant is with a provider that names no region. Section 3.2 " +
                "says what we still promise about it. Our own copy of the recording and " +
                "transcript — the system of record, the one the product reads and the one our " +
                "retention periods govern — is in the storage described in the table above.",
            },
          ],
        },
        {
          id: "llm-residency",
          heading: "3.2 The language model does not run in India, and what we still promise",
          blocks: [
            {
              kind: "para",
              text:
                "The language model does not run in an Indian region, and its provider lets " +
                "us choose no region. What we do promise is about our code, not about a " +
                "country.",
            },
            {
              kind: "para",
              text:
                "The one provider our code may reach for the language model is fixed in the " +
                "source and written down once. No setting may carry a region, an address or a " +
                "provider it does not name. So no change to our software can send the words " +
                "of a call to a provider the source does not declare; only a reviewed change " +
                "to that declaration can. Moving to another provider would be a change under " +
                "clause 5 of the Data Processing Addendum, notified before it takes effect.",
            },
          ],
        },
        {
          id: "byok",
          heading: "3.3 The AI model is ours to choose, and it is included",
          blocks: [
            {
              kind: "para",
              text:
                "The models behind your agents and the in-app assistant run under our own " +
                "account. There is no model for you to pick, so nothing you set in the " +
                "product changes which company handles the words of a call or where. No model " +
                "adds a charge.",
            },
          ],
        },
        {
          id: "speech-vendor-terms",
          heading: "3.4 What the speech company does with what it receives",
          blocks: [
            {
              kind: "callout",
              tone: "warning",
              title: "Your calls and their transcripts may be processed outside India",
              text:
                "We chose an Indian company for post-call extraction, to speak most voices of the " +
                "cheaper quality and to hear callers when the phone carrier cannot. Its privacy " +
                "policy says personal data may be transferred to and processed in countries " +
                "outside India, and names United States cloud infrastructure and analytics " +
                "providers, European Union model and security vendors, and other jurisdictions as " +
                "necessary to provide the service; the safeguards it names are EU Standard " +
                "Contractual Clauses, adequacy decisions and data-processing agreements. Its " +
                "India-storage commitments cover voice biometric data in its content-studio " +
                "product and payment data, not the ordinary API traffic our service generates. " +
                "We do not let our providers train their AI on your personal data or your " +
                "callers'.",
            },
            {
              kind: "para",
              text:
                "The phone carrier's own terms for its speech work. Its published addendum for " +
                "its artificial-intelligence features, which " +
                "counts speech recognition and synthesis among them, lets it use what it is sent, " +
                "and what it makes from it, to develop and improve those features once it has " +
                "been anonymised and combined with others'. It does not say how long it keeps the " +
                "sound or the words of a call it turns into text or speech, and we have not " +
                "established it. No data-processing agreement with it is in place.",
            },
            {
              kind: "para",
              text:
                "It hears callers, live, when the phone carrier cannot, and reads the words of " +
                "most agents on the cheaper voice quality, as well as reading every transcript " +
                "after the call. A live voice cannot be masked on its way to it.",
            },
            {
              kind: "para",
              text:
                "We have not signed an order form or enterprise agreement with that company. If " +
                "one is a condition of your signing, tell us before you sign rather than after.",
            },
            {
              kind: "para",
              text:
                "What that company says about keeping what it receives, so this page is " +
                "complete rather than only corrected. Content submitted through its " +
                "APIs — inputs and outputs — is retained by default for 30 days after " +
                "last access, on a setting it describes as user-configurable; account " +
                "and profile data for the life of the account plus 90 days unless " +
                "earlier deletion is requested in writing; voice samples and models " +
                "until consent is withdrawn plus 30 days; and security incident logs " +
                "for seven years. On a deletion request it says it deletes within " +
                "30 days of verifying the request, except where retention is required " +
                "by law, where the data is needed for ongoing legal proceedings, or " +
                "where technical limitations prevent deletion — in which case it " +
                "anonymises instead. One gap we will not paper over: we have not been " +
                "able to find where in that company's console the 30-day content " +
                "retention is actually changed, so we do not claim to have changed it " +
                "and we do not describe a control we have not found.",
            },
          ],
        },
        {
          id: "in-app-assistant",
          heading: "3.5 What the in-app assistant sends out, and what it keeps",
          blocks: [
            {
              kind: "para",
              text:
                "The assistant inside a client's dashboard answers questions about the screen in " +
                "front of it and fills in that screen's fields. It also looks things up in the " +
                "client's own account — their leads, their recent calls, their " +
                "campaigns, their agents, counts describing how the business is doing, " +
                "and their own knowledge content — and it can propose a small set of " +
                "changes for a person to confirm. It can also make " +
                "the changes a person asks for: one that can be taken back and reaches " +
                "nobody is made at once with an Undo, and anything that calls someone, " +
                "spends money, publishes, deletes or changes the do-not-call list still " +
                "waits for a person to confirm it. It is on from the start, by the " +
                "client's instruction in our Terms of Service, and that account's owner " +
                "can turn it off in Settings at any time; we record who accepted the " +
                "terms, who turned it off or on again, and when. " +
                "Our own staff's assistant in our administration console " +
                "has no such switch and masks nothing.",
            },
            {
              kind: "para",
              text:
                "While it is on, what the language-model providers on the assistant leg " +
                "receive is unmasked, and the language-model row above says it: what a person " +
                "types, the files they attach, and what the assistant reads in the account to " +
                "answer — leads and contacts with their phone numbers and contact details, " +
                "and calls with their full transcripts and summaries. Every read of a full " +
                "transcript writes an audit entry. The one exception is the standby, the " +
                "post-call extraction company: it is sent only the conversation's text with " +
                "phone numbers, email addresses and identity numbers replaced by markers, " +
                "never a file and never anything the assistant read — a property of the code " +
                "rather than an instruction in a prompt, which matters because a prompt is " +
                "not an access control. As for the assistant, a provider serves it only where " +
                "somebody here has read that provider's own published position on training " +
                "with what it receives, and, where the answer depends on which plan our " +
                "account is on, recorded that answer against the account.",
            },
            {
              kind: "para",
              text:
                "The assistant also keeps something. It stores what a client's user " +
                "asked, as they typed it, and what it answered, per person; that record " +
                "is deleted when the user's last signed-in session ends or expires, when " +
                "they start again, when the client's transcript retention period runs " +
                "out, when the account closes, and, for anything containing a caller's " +
                "phone number, when that caller's erasure request runs. An hourly job " +
                "reads a run of those back to a language model to distil short durable " +
                "notes about the business, and the instructions of routines a user " +
                "saves are kept too. Identifiers are stripped before those notes and " +
                "instructions are written; that pass catches numbers, not names. The " +
                "notes are deleted after 180 days and entirely when an account closes. Section " +
                "3.2 of the Privacy Policy describes them, " +
                "section 9 carries the period, and section 12.4 states the one thing an " +
                "erasure request does not do with them.",
            },
            {
              kind: "para",
              text:
                "A client's user can attach up to five files to a " +
                "question: pictures, PDFs, and text, CSV, Word, Excel and PowerPoint files. " +
                "The user's own browser prepares each one — a picture is re-drawn without " +
                "its location and camera details, an Office file is reduced to its text, " +
                "and a PDF goes as it is with the text the browser found in it, read only " +
                "if the PDF itself cannot be — " +
                "and our service streams what arrives into the object-storage provider's " +
                "private storage without opening it, then sends it as it is to the " +
                "language-model provider answering that question, unredacted: a number, " +
                "a name or anything else in an attached file reaches the provider whole, " +
                "and the standby is never sent one. We do not " +
                "review attached files, redact them or scan them for malware. The client, " +
                "as Data Fiduciary, decides what its people may attach and is responsible " +
                "for having the right to share it (Terms of Service, clause 5; Data " +
                "Processing Addendum, clause 2). The files are deleted when the user " +
                "removes one, clears the conversation, or their last signed-in session " +
                "ends or expires; when the account closes; and in any case within 30 days " +
                "by a rule on the storage itself. The conversation keeps only how many " +
                "files a question carried, never their names or contents.",
            },
          ],
        },
        {
          id: "voice-vendor-terms",
          heading: "3.6 What the voice-synthesis company's own terms allow, and what we have not established",
          blocks: [
            {
              kind: "callout",
              tone: "warning",
              title: "It sells its no-retention option only on a plan we cannot buy",
              text:
                "The dearer of the two voice qualities is spoken by a separate " +
                "voice-synthesis company, and a client choosing it should read what that " +
                "company's own published documents say before they do. Our program sends " +
                "the agent's words for the dearer quality to that company, on our own " +
                "account with it. We do not let our providers train their AI on your personal data " +
                "or your callers'. What follows is quoted from its documents. Its " +
                "zero-retention option, under which " +
                "submitted text and generated audio are not kept at all, is available " +
                "only on its enterprise plan; on the plans we could buy, what it keeps is " +
                "governed by its published data-processing agreement instead, and that " +
                "agreement is where the question is answered rather than by the " +
                "zero-retention option. And its privacy policy states that its services " +
                "“are designed for users in the United States only and are not " +
                "intended for users located outside the United States” — which we " +
                "quote in full because it is an unusual thing for an Indian business's " +
                "supplier to say, and paraphrasing it would soften it.",
            },
            {
              kind: "para",
              text:
                "What we have not established, listed rather than left for you to " +
                "assume. We have not established where this vendor processes the text " +
                "we send it: its published documents, as read to us, name no " +
                "region and make no residency commitment, so the Location cell says so " +
                "instead of naming a country. We have not established the retention " +
                "periods that apply on a plan we could actually buy — only that they " +
                "come from the data-processing agreement and not from the zero-retention " +
                "option. We have not established whether that agreement can be entered " +
                "on a self-serve plan without a sales conversation, so we do not tell " +
                "you that one is in place. Each of those is a question with an answer " +
                "somebody can get, and none of them is a gap we would fill with a " +
                "plausible sentence.",
            },
            {
              kind: "para",
              text:
                "Two limits on all of the above. First, it receives anything only for agents a " +
                "client has put on the dearer quality. Second, it receives only the words your " +
                "agent speaks — never the " +
                "caller's audio, the transcript, the recording, or anything from your dashboard — " +
                "so the material above bears on what your agent says, which can include personal " +
                "data a caller gave, such as a name or the details of an order, where the agent " +
                "says it back, and not on the call as a whole. An agent on the cheaper quality " +
                "sends nothing to this company: its voice is made by the speech company or by " +
                "the phone carrier.",
            },
          ],
        },
        {
          id: "call-runtime",
          heading: "3.7 Our own call program, and the platform we used before",
          blocks: [
            {
              kind: "callout",
              tone: "warning",
              title: "No company runs your calls for us, and the ones that receive part of a call are listed here",
              text:
                "Our own program runs every call. The companies that receive " +
                "something from a call are the phone carrier, the speech company, the " +
                "language-model provider, the voice-synthesis company where an agent is on the " +
                "dearer quality, and the cloud service that runs our call program. None of " +
                "them is asked to keep a recording or transcript for us: the recording goes to " +
                "our own storage and the transcript to our own database. What the phone carrier, " +
                "the speech company and the language-model provider keep of what they receive is " +
                "set by their own terms (section 3.4 and the language-model row). No data " +
                "processing agreement is in place yet with the carrier or the cloud service, and " +
                "clause 5 of the Data Processing Addendum says so.",
            },
            {
              kind: "para",
              text:
                "The platform we used before. Before our own program, a hosted voice platform " +
                "ran the whole call: it answered on numbers it " +
                "rented to us, heard the caller, ran the model, spoke and recorded. It " +
                "runs no calls now, but it may still hold the recordings, transcripts and " +
                "details of the calls it ran until it deletes them, which is why it is " +
                "still on this page. While it ran calls for us we set it to keep each " +
                "client's calls for no longer than that client's own recording and " +
                "transcript periods, capped by its plan, and asked it to delete a call's " +
                "content when our period for that call ended and for every call of a " +
                "person who asked to be erased or a client whose account was closed. Its " +
                "founder told us in writing that it would sign a data " +
                "processing agreement and how it treats recordings on each of its plans; " +
                "we hold no signed agreement with it, so those are its statements and not " +
                "terms we hold. We record its copy of anything as deleted only once it confirms the " +
                "deletion in writing, and we will not tell a person their records there " +
                "are gone before then.",
            },
          ],
        },
      ],
    },
    {
      id: "named-list",
      heading: "4. The named list",
      blocks: [
        {
          kind: "para",
          text:
            "A named list of our current sub-processors — each company, the category it " +
            "is in, what it receives, where it processes and its status — is available " +
            "on request. Email {{DATA_PROTECTION_CONTACT_EMAIL}}. It carries the same " +
            "facts as the table above, company by company, and it is the list the " +
            "notices in section 5 are given against: a new company in a category already " +
            "on this page is notified exactly as a new category would be.",
        },
      ],
    },
    {
      id: "changes",
      heading: "5. Changes to this list",
      blocks: [
        {
          kind: "para",
          text:
            "We will give clients at least 30 days' notice by email before a new " +
            "sub-processor starts processing their data, or before an existing one moves " +
            "to a materially different location. A client who reasonably objects on data " +
            "protection grounds may raise it with us under clause 5 of the Data " +
            "Processing Addendum, and if we cannot find a workaround they may terminate " +
            "the affected part of the service without penalty for the remainder of the " +
            "term.",
        },
        {
          kind: "para",
          text:
            "Replacing an existing sub-processor with one performing the same function in " +
            "an emergency — a vendor outage or a security incident — may happen without " +
            "notice. We will tell affected clients as soon as we reasonably can, and in " +
            "any event within 72 hours.",
        },
      ],
    },
  ],
};
