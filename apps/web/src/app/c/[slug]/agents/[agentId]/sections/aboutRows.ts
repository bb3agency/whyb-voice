import type { AgentRow } from "./agentSections";

/** What each open row adds to what the assistant is told of the page: its title, and what it holds. */
export const ROW_ABOUT: Readonly<Record<AgentRow, { title: string; holds: string }>> = {
  opening: {
    title: "opening",
    holds:
      "what every call keeps to (the truthful answers and the opening notices), and each Inbound line and campaign in its voice with the first thing it says there and a link to change its words",
  },
  voice: { title: "voice", holds: "the voice callers hear and the others to choose from, how it sounds, and its languages" },
  knowledge: {
    title: "what it knows",
    holds:
      "the questions this agent needs answered, the mistakes it made on real calls (which WHYB Voice fixes), Try it (a chat and a test call on just the business: the company training and knowledge with no script; or a link to the own test call of one of its Inbound lines or campaigns), what the agents know, with a link to teach them more, and Test your agent: one run of the questions callers asked, the owner's own tests and the rules every agent keeps",
  },
  actions: { title: "actions", holds: "the integrations it may use on calls" },
  notes: {
    title: "what it notes",
    holds:
      "the details each of its campaigns and Inbound lines writes down after a call, and how its calls can end; both are changed on What is noted",
  },
  handover: { title: "hand over to", holds: "who takes the call when a caller asks for a person, and the latest handovers" },
  settings: {
    title: "settings",
    holds:
      "call length, pauses and silence, remembering callers, its name, job and languages, its alerts, guiding callers on a screen, how well it thinks, and deleting it",
  },
};

/** What the assistant is told while every row is shut. */
export const PAGE_HOLDS =
  "one row for each of its Inbound lines and campaigns, then rows that open in place (Opening, Voice, What it knows, Actions, What it notes, Hand over to, Settings), and beside them how set up it is, what is left before its first call, and its latest calls";
