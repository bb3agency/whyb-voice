import { formatCount } from "@/components/ui";

/** The rights desk's own words (D-943), one short line each. */
export const DESK_COPY = {
  heading: "Requests from your customers",
  why:
    "A customer can ask to see, correct or erase their data. The law gives you 90 days to " +
    "answer. Log each request here so the clock is kept for you.",
  log: "Log a request",
  loading: "Loading requests",
  empty: "No customer has asked about their data yet.",
  counts: (open: number, soon: number, overdue: number) =>
    `${formatCount(open)} open · ${formatCount(soon)} due soon · ${formatCount(overdue)} overdue`,
  asked: (channel: string, day: string) => `${channel}, ${day}`,
  closed: (status: string) => (status === "refused" ? "Refused" : "Answered"),
  due: (day: string) => `Due ${day}`,
  code: (ref: string) => `Code ${ref}`,
  codeWhy: "A one-way code of their number. We never list the number.",
  export: "Export their data",
  erase: "Erase their data",
  erasing: "Being erased. This is marked answered when it finishes.",
  kindField: "What they asked for",
  channelField: "How they asked",
  phoneField: "Their phone number",
  askedField: "When they asked",
  askedHint: "The 90 days start here.",
  phoneHint: "10 digits, or the full number with +.",
  phoneMissing: "Enter their phone number.",
  closeRequest: "Close this request",
  closeTitle: "Close this request?",
  closeQuestion: "How did it end?",
  closing: "Closing…",
  closeBody: "This stops its 90-day clock. It cannot be opened again.",
  closedAs: (answer: string) => `Closed: ${answer.charAt(0).toLowerCase()}${answer.slice(1)}`,
  logSubmit: "Log it",
  logging: "Logging…",
  logged: "Request logged",
  notLogged: "The request was not logged",
} as const;

export function daysLeftLine(days: number): string {
  if (days < 0) return days === -1 ? "1 day overdue" : `${-days} days overdue`;
  if (days === 0) return "Due today";
  return days === 1 ? "1 day left" : `${days} days left`;
}
