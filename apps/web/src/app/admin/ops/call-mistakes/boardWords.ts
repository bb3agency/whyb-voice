import { formatCount, formatCountOf, formatISTDate } from "@/components/ui";
import type { PlatformMistake, PlatformMistakeState, PlatformMistakes } from "@/lib/api/callMistakes";
import { engineInSentence } from "@/lib/engineLabel";
import { plainWords } from "@/lib/plainWords";

/** The states in which callers hear the mistake today. */
export const REACHING: ReadonlySet<PlatformMistakeState> = new Set<PlatformMistakeState>(["reaching", "back"]);

/** How often callers heard it, or why nothing is said of today. */
export function factLine(row: PlatformMistake, checkedCalls: number): string {
  switch (row.state) {
    case "reaching":
    case "back":
      return [
        `Heard on ${formatCount(row.calls)} of ${formatCountOf(checkedCalls, "call")}`,
        // Under a hundred calls the rate would only be the same fraction made to look exact.
        checkedCalls >= 100 ? `${row.per_100_calls} in 100` : null,
        formatCountOf(row.accounts, "client"),
        row.last_seen_at ? `last on ${formatISTDate(row.last_seen_at)}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
    case "stopped":
      return `Stopped ${formatCountOf(row.stopped, "time")} before the caller heard it`;
    case "quiet":
      return row.last_seen_at
        ? `Not heard since ${formatISTDate(row.last_seen_at)}, over ${formatCountOf(row.clean_calls, "call")}`
        : `Not heard on any of ${formatCountOf(row.clean_calls, "call")}`;
    case "no_calls": {
      const last = formatISTDate(row.earlier_example?.started_at);
      return `Heard on ${formatCountOf(row.earlier_calls, "earlier call")}${last ? `, last on ${last}` : ""}`;
    }
    case "never_seen":
      return "Never heard on any call";
    default:
      // The API is released apart from this page, so a state may be newer than the ones above.
      return plainWords(row.state);
  }
}

/** What is being done about a mistake callers hear, agent by agent. */
export function workLine(row: PlatformMistake): string {
  const stopped =
    row.stopped > 0 ? `Stopped ${formatCountOf(row.stopped, "more time", "more times")} before callers heard it. ` : "";
  const ours = row.item_opened_at ? `Waiting for you since ${formatISTDate(row.item_opened_at)}. ` : "";
  return `${stopped}${ours}${doing(row)}`.trim();
}

type CaseState = keyof typeof CASE_WORDS;

/** Each state of an agent's case (`repair_cases.CaseState`), after the number of agents in it. */
const CASE_WORDS = {
  person: "out of automatic tries",
  script: "being fixed in the script",
  testing: "testing a fix",
  watching: "fixed, watching calls",
  unseen: "not seen again on a replay, watching calls",
  waiting: "waiting for a new call, because the campaign or line has ended",
  pip_off: "waiting until Pip is on for the account",
  off: "with repairs switched off",
  fixed: "fixed",
} as const;

function doing(row: PlatformMistake): string {
  // An API from before this screen sends no cases.
  const cases: Partial<Record<string, number>> = row.cases ?? {};
  const parts = (Object.keys(CASE_WORDS) as CaseState[])
    .filter((state) => (cases[state] ?? 0) > 0)
    .map((state) => `${formatCountOf(cases[state]!, "agent")} ${CASE_WORDS[state]}`);
  if (parts.length === 0) return "";
  const said = parts.join(", ");
  return `${said.charAt(0).toUpperCase()}${said.slice(1)}.`;
}

/** The page's one sentence: what is true today, and why nothing is claimed where nothing can be. */
export function boardSummary(board: PlatformMistakes): { strong: string; rest: string } {
  const engine = engineInSentence(board.engine_label);
  const reaching = board.items.filter((row) => REACHING.has(row.state)).length;
  if (board.checked_calls === 0) {
    return {
      strong: `No calls on ${engine} yet`,
      rest: board.last_call_at
        ? `, so there is nothing to judge. The last checked call was on ${formatISTDate(board.last_call_at)}.`
        : ", so there is nothing to judge.",
    };
  }
  const calls = `${formatCountOf(board.checked_calls, "call")} on ${engine} in ${board.window_days} days`;
  if (reaching > 0) {
    return {
      strong: `${formatCountOf(reaching, "kind")} of mistake still ${reaching === 1 ? "reaches" : "reach"} callers`,
      rest: `, from ${calls}.`,
    };
  }
  const few = board.checked_calls < board.enough_calls;
  return {
    strong: "No mistake reaches callers",
    rest: few
      ? ` so far, from ${calls}. It takes ${formatCountOf(board.enough_calls, "call")} to say one is gone.`
      : `, from ${calls}.`,
  };
}
