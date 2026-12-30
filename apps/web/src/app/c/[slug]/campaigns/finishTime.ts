import type { CampaignProgress } from "@/lib/api/campaigns";
import { istDateStamp, ofAnotherYear } from "@/lib/istTime";

/** When a campaign ends, in words (D-1210). Every instant is the server's, read in India's time. */

type Finish = CampaignProgress["finish"];
type Speed = CampaignProgress["speed"];

const ZONE = "Asia/Kolkata";
const CLOCK = new Intl.DateTimeFormat("en-IN", { timeZone: ZONE, hour: "numeric", minute: "2-digit", hour12: true });
const DAY_WORDS = { weekday: "short", day: "numeric", month: "short" } as const;
const DATE = new Intl.DateTimeFormat("en-IN", { ...DAY_WORDS, timeZone: ZONE });
const DATE_YEAR = new Intl.DateTimeFormat("en-IN", { ...DAY_WORDS, timeZone: ZONE, year: "numeric" });

const FIVE_MINUTES = 5 * 60_000;
const DAY_MS = 86_400_000;

/** To five minutes: an estimate to the minute claims more than anybody knows. */
const rounded = (iso: string) => new Date(Math.round(Date.parse(iso) / FIVE_MINUTES) * FIVE_MINUTES);
const clock = (at: Date) => CLOCK.format(at).toLowerCase().replaceAll("\u202f", " ");

function dayWord(at: Date, now: Date): string {
  const day = istDateStamp(at);
  if (day === istDateStamp(now)) return "today";
  if (day === istDateStamp(new Date(now.getTime() + DAY_MS))) return "tomorrow";
  return (ofAnotherYear(day, now) ? DATE_YEAR : DATE).format(at);
}

/** "1:15 pm today", "11:00 am tomorrow", "4:30 pm, Tue, 29 Dec". */
export function endWords(iso: string, now: Date): string {
  const at = rounded(iso);
  const day = dayWord(at, now);
  return day === "today" || day === "tomorrow" ? `${clock(at)} ${day}` : `${clock(at)}, ${day}`;
}

/** "1:00 pm and 1:50 pm", with the day said where the two ends fall on different ones. */
export function rangeWords(from: string, to: string, now: Date): string {
  const [a, b] = [rounded(from), rounded(to)];
  if (istDateStamp(a) !== istDateStamp(b)) return `${endWords(from, now)} and ${endWords(to, now)}`;
  const day = dayWord(a, now);
  return `${clock(a)} and ${clock(b)}${day === "today" ? "" : day === "tomorrow" ? " tomorrow" : `, ${day}`}`;
}

/** "About 3 hours", "About 40 minutes". */
function lengthWords(ms: number): string {
  const minutes = Math.max(5, Math.round(ms / FIVE_MINUTES) * 5);
  if (minutes < 60) return `About ${minutes} minutes`;
  const hours = Math.round(minutes / 30) / 2;
  if (hours === 1) return "About an hour";
  return `About ${Number.isInteger(hours) ? hours : `${Math.floor(hours)}½`} hours`;
}

/**
 * The finish of a campaign not started, for the box beside it. A draft's is worked out as if it
 * began now, so it says so; the length counts any wait for calling hours, because the end does.
 */
export function plannedFinish(finish: Finish, status: CampaignProgress["status"], now: Date): string {
  if (finish.state !== "ready" || !finish.at) return "Finish time after a few more calls";
  const end = endWords(finish.at, now);
  if (status !== "draft") return `Done by about ${end}`;
  const today = dayWord(rounded(finish.at), now) === "today";
  const length = lengthWords(Date.parse(finish.at) - now.getTime());
  return today ? `${length} if started now, by ${end.replace(" today", "")}` : `If started now, done by about ${end}`;
}

/** Whose past calls the finish rests on. */
export const BASED_ON: Record<NonNullable<Finish["based_on"]>, string> = {
  campaign: "this campaign's own calls",
  client: "your past calls",
  similar: "calls of businesses like yours",
  everyone: "calls on WHYB Voice",
};

/** Why it has no more calls at once than it has now. */
export const SPEED_WORDS: Record<Exclude<Speed["limited_by"], "not_calling">, string> = {
  campaign_setting: "Full speed",
  client_limit: "The most your account can have now",
  lines_shared: "Lines are busy now. It speeds up when they free.",
  people_left: "Few people are due just now",
};

/** The most it could reach with lines free: its own setting, or its account's lines where those are what hold it. */
export function fastest(progress: Pick<CampaignProgress, "concurrency" | "effective_concurrency">): number {
  return Math.max(1, Math.min(progress.concurrency, progress.effective_concurrency));
}
