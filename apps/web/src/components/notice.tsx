"use client";

import { QueryClientContext } from "@tanstack/react-query";
import clsx from "clsx";
import { useContext, useId } from "react";
import type { ReactNode } from "react";

import { WithContactLink } from "@/components/contactUs";
import { NOTICE_DOT } from "@/components/console/statusPill";
import { TEXT_ACTION } from "@/components/console/textAction";
import { outcomeUnknown } from "@/lib/api/afterWrite";
import { ApiProblem } from "@/lib/api/client";
import { SAVED_GOES_LIVE_LATER, isSavedGoesLiveLater } from "@/lib/api/phoneServiceCodes";
import { lookFor } from "@/lib/look";
import { say, sayGiven, sayWith } from "@/lib/words/say";


/**
 * The problem kinds where a support reference is worth printing.
 *
 * A reference is for a failure only WE can look into. `validation`, `permission`,
 * `auth`, `not_found`, `conflict` and `business_rule` are the API telling the person what
 * it needs — a 32-character id beside "check what you entered" makes a typo look like an
 * outage, which is exactly what the photographed sign-in box did. The three kinds here
 * are the ones whose answer is in a log line rather than on the screen
 * (`apps/api/core/errors.py`: `dependency`, `transient`, `internal`).
 */
export const REFERENCE_KINDS: ReadonlySet<string> = new Set(["dependency", "transient", "internal"]);

/** A sentence that says only that something failed: nothing beside a notice that already names what. */
const SAYS_ONLY_THAT_IT_FAILED =
  /^(we could not (load|finish|complete|read) (this|that)|something went wrong( (at our end|on our side))?|something on our side stopped this from going through|please wait a moment|we are busy just now)\.?$/i;
/** A sentence, rather than the bare name of what failed. */
const SAYS_SOMETHING = /[.?!:]$|లేదు|లేము|\b(cannot|not|no|nothing|could|failed|did|is|are|was|were|has|have)\b|n[’']t\b/i;
/** "Try again in a minute.", whatever follows it. */
const TRY_AGAIN = /^((wait a few seconds, then )?try again( in a (minute|moment|few seconds))?|reload the page)\.?(\s+|$)/i;

/** "Not found" and "Not found." are one sentence: a title its detail repeats is not printed twice. */
export function sameSentence(a: string, b: string): boolean {
  const bare = (text: string) => text.trim().replace(/[.!]+$/, "").toLowerCase();
  return bare(a) === bare(b);
}

/**
 * Asks again for the reads on this screen that ended in this very error, or nothing where none did:
 * a refused save is not repeated from its notice. It means a screen that only passes the error on
 * still offers a way forward.
 */
function useReadAgain(error: unknown): (() => void) | undefined {
  const client = useContext(QueryClientContext);
  // A person who may not see something is told so; asking again changes nothing.
  if (typeof window === "undefined" || !client || !error || (error instanceof ApiProblem && error.status === 403)) return undefined;
  if (!lookFor(window.location.pathname)) return undefined;
  const reads = { type: "active" as const, predicate: (query: { state: { error: unknown } }) => query.state.error === error };
  return client.getQueryCache().findAll(reads).length > 0 ? () => void client.refetchQueries(reads) : undefined;
}

/**
 * Renders an RFC-9457 problem the way its fields intend.
 *
 * The reason this exists instead of `alert(error.message)`: the API distinguishes a
 * compliance refusal ("this number is on the do-not-call list") from a transient
 * failure, and tells us which is which via `retryable` + `remediation`. Flattening
 * both into "something went wrong" would make the compliance gate look like a bug.
 *
 * ## The hierarchy, and why the support reference moved down it
 *
 * A live sign-in refusal was photographed reading: *"One or more fields are invalid /
 * Correct the fields named in this response and send the request again / password: String
 * should have at least 12 characters / Support reference: 9c83825c…"*. The server half of
 * that is somebody else's fix. THIS half is that four things were given near-equal weight,
 * and the only one that helped — use a longer password — was third.
 *
 * So: the sentence is the loudest thing in the box; what to do next sits under it; and the
 * support reference is shown **only when there is genuinely something for support to look
 * up**. A 4xx is the API telling the person what it needs — a 32-character id beside it is
 * noise that makes a fixable refusal look like an outage. A 5xx, an unclassified failure,
 * or a refusal that names nothing to do, is ours: there the reference is the whole point,
 * because it is what turns "it broke" into a row somebody can find.
 *
 * `break-words` on every element that can hold server prose, because the server puts the
 * CLIENT's own strings in it — the endpoint URL they typed on `/integrations`, a slug, a
 * host. One 300-character token with no space in it walked a 320px card off the screen,
 * and `overflow-wrap` does not inherit past a child that sets its own.
 */
export function ProblemNotice({
  error,
  onRetry: retryOfTheScreen,
  what: named,
  note,
  shownAtField = [],
}: {
  error: unknown;
  onRetry?: () => void;
  /**
   * The screen's own name for what did not load ("Your quality reports could not be loaded"),
   * above the server's sentence, so one failed read is one notice with one button. With it,
   * the retry is always offered: a read is safe to repeat whatever the server said of the last one.
   * A bare name ("Your alerts") is made a sentence, or nothing on the notice says that it failed.
   */
  what?: string;
  /** What the failure does not mean ("This does not mean there are none."). */
  note?: string;
  /** Field names whose message the screen draws beside its control, so it is not said twice. */
  shownAtField?: readonly string[];
}) {
  const whatId = useId();
  const readAgain = useReadAgain(error);
  const onRetry = retryOfTheScreen ?? readAgain;
  // "Nothing was switched" is not ours to say of a write whose answer was lost: the notice's own
  // words send the person to look. A read passes its retry, and a read changes nothing.
  const unsure = onRetry === undefined && outcomeUnknown(error);
  const what = unsure
    ? undefined
    : named !== undefined && !SAYS_SOMETHING.test(named)
      ? say("{named} did not load.", { named })
      : named;
  if (!error) return null;
  if (isSavedGoesLiveLater(error)) {
    // Not a failure: the change is kept and goes live by itself. Said as a status, once.
    return (
      <p role="status" data-notice="info" className={clsx(NOTICE_BASE, NOTICE_BAR.info)}>
        {sayGiven(SAVED_GOES_LIVE_LATER)}
      </p>
    );
  }
  const problem = error instanceof ApiProblem ? error : null;
  const listed = problem?.fields?.filter((f) => !shownAtField.includes(f.field)) ?? [];
  // A blank `detail` is the ABSENCE of a sentence, and `ApiProblem` now hands one back as
  // `"We could not finish that."` rather than as `""` — but a plain `Error` thrown by a
  // screen ("This preview could not be loaded.") reaches here too, and an empty message on
  // one of those would still paint a box with no words in it.
  // The server joins every field's message into its one sentence, so a refusal whose fields are all
  // answered beside their controls would be read twice.
  const allAtFields = Boolean(problem?.fields?.length) && listed.length === 0;
  const title = allAtFields
    ? say("Fix what is marked, then try again.")
    : problem?.message?.trim() ||
      (problem === null ? say("Something went wrong.") : say("We could not finish that."));
  // One wrong field makes the sentence and the list the same words, one under the other.
  const list = listed.length === 1 && sameSentence(listed[0].message, title) ? [] : listed;
  // Anything that is not an ApiProblem never reached the API — a dropped connection,
  // a DNS failure, a laptop that slept. The API's `retryable` cannot speak for those,
  // and they are the most retryable failures there are, so the button must not depend
  // on it: without this, a client on a train watches a screen with no way forward
  // except reloading the page.
  // See the docstring: a reference is for a failure only WE can look into. A 4xx that
  // told the person what it needs is not one, and the id beside it only competes with the
  // instruction.
  const ours = problem !== null && REFERENCE_KINDS.has(problem.kind);
  // A failed read of ours is offered again too, whatever `retryable` says (`ApiProblem.wasRead`).
  const canRetry =
    Boolean(onRetry) &&
    (what !== undefined || problem === null || problem.retryable || (problem.wasRead && ours));
  // Beside "Try again" a sentence that says only that is the button read twice.
  // A conflict's advice names a way on that no field says ("choose sunrise-clinic-2").
  const advice = allAtFields && problem?.status === 422 ? "" : (problem?.remediation?.trim() ?? "");
  const remediation = canRetry && (what !== undefined || TRY_AGAIN.exec(advice)?.[0] === advice) ? advice.replace(TRY_AGAIN, "") : advice;
  // A RESPONSE THAT ARRIVED speaks for itself: its own headline above its own sentence.
  // Only a received problem (`status > 0`) gets the headline — the browser's own problems
  // (`status: 0`: no reply, a timeout, a local auth refusal) restate their title in their
  // detail, and printing both would say the same thing twice.
  const headline =
    problem !== null && problem.status > 0 && problem.title && !sameSentence(problem.title, title)
      ? problem.title
      : null;
  return (
    <div role="alert" data-notice="stop" className={clsx(NOTICE_BASE, NOTICE_BAR.stop)}>
      {what && <p id={whatId} className="break-words font-semibold text-ink">{what}</p>}
      {note && <p className="break-words text-ink-muted">{note}</p>}
      {headline && !(what && SAYS_ONLY_THAT_IT_FAILED.test(headline)) && (
        <p className={what ? "break-words text-ink-muted" : "break-words font-semibold text-ink"}>{sayGiven(headline)}</p>
      )}
      {!(what && SAYS_ONLY_THAT_IT_FAILED.test(title.trim())) && (
        <p className={headline || what ? "break-words text-ink-muted" : "break-words font-semibold text-ink"}>{sayGiven(title)}</p>
      )}
      {remediation && (
        <p className="break-words text-ink-muted">
          <WithContactLink text={sayGiven(remediation)} />
        </p>
      )}
      {problem === null && (
        /* A plain `Error` thrown by a screen reaches this arm, never a transport failure
           (those arrive as `TransportProblem`). So it names no cause and promises no
           outcome: the screen's own sentence above says what did not happen. */
        <p className="break-words text-ink-muted">
          {what && canRetry ? null : `${say("Try again in a moment.")} `}
          <WithContactLink text={say("If it keeps happening, contact us.")} />
        </p>
      )}
      {list.length ? (
        /* The noun is the server's `label` or nothing: `f.field` is a wire path, and
           printing it put our schema's word in front of the person's own. */
        <ul className="mt-1 list-inside list-disc text-ink-muted">
          {list.map((f) => (
            <li key={f.field} className="break-words">
              {f.label ? <span className="break-words font-semibold text-ink">{sayGiven(f.label)}: </span> : null}
              {sayGiven(f.message)}
            </li>
          ))}
        </ul>
      ) : null}
      {(canRetry || (ours && problem.traceId)) && (
        // The finger's room under the last line is the notice's own foot, not more of it.
        <div className={clsx("mt-1 flex flex-wrap items-center gap-x-4 gap-y-1", canRetry && "touch:-mb-3")}>
          {canRetry && (
            <button type="button" onClick={onRetry} aria-describedby={what ? whatId : undefined} className={TEXT_ACTION}>
              {say("Try again")}
            </button>
          )}
          {ours && problem.traceId && (
            /* Secondary on purpose: the sentence and the action lead, and this is only what
               support asks for. The full id stays in the text (one click selects it) because
               it is what our request log is searched by. */
            <p className="break-words text-meta text-ink-faint">
              {sayWith("Error code {part}", { part: <span className="inline-block max-w-full select-all break-all font-mono">{problem.traceId}</span> })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The tones a status can carry: cleared, under way, needs a look, refused, nothing on
 * file. They are the vocabulary the API already speaks about a client's own state, so the
 * colours live here rather than being re-picked per screen.
 *
 * `info` is "moving, nothing to do": a task running, a call ringing. It is blue rather
 * than grey because grey already means "nothing on file", and an owner scanning a list
 * should tell "still going" from "never started" without reading (Atlassian's lozenge
 * keeps the same split: `inprogress` blue, `default` grey).
 */
export type NoticeTone = "ok" | "info" | "warn" | "stop" | "neutral";

/**
 * The tone of a notice is its LEFT RULE and nothing else. Chart fills, not text tokens:
 * the rule is a mark beside words that carry the meaning, so it is not held to 4.5:1.
 */
export const NOTICE_BAR: Record<NoticeTone, string> = {
  ok: "border-brand",
  info: "border-series-2",
  warn: "border-chart-warn",
  stop: "border-chart-danger",
  neutral: "border-chart-neutral",
};

/**
 * An ICON's ink per tone: the glyph beside the words, so a scan finds what needs a look
 * by colour and by shape. Text tokens, held to 4.5:1 (`tests/contrastTokens.test.ts`),
 * because a 16px glyph has to read on its own ground as a non-text mark at 3:1 and the
 * fills (`--chart-warn` is 1.7:1 on white) do not.
 */
export const TONE_INK: Record<NoticeTone, string> = {
  ok: "text-success",
  info: "text-info",
  warn: "text-warn",
  stop: "text-danger",
  neutral: "text-ink-faint",
};

/**
 * The quiet notice frame: the page's own white ground, a 2px tone rule on the left, ink
 * text. Exported for the few hand-rolled notices that cannot take `NoticeBox` (a
 * `<label>`, a `<li>`); `tests/noticeStyle.test.ts` rejects tinted notice cards.
 */
/**
 * A site-wide strip above the content (offline, maintenance, view-as): a hairline under
 * white, ink text, and a tone dot before the sentence. Never a tinted band. It begins on the bar's
 * own left edge, the logo's.
 */
export const SITE_STRIP = "flex items-start gap-2 border-b border-line bg-surface px-4 py-2 text-sm text-ink lg:px-[18px]";

export const NOTICE_BASE = "space-y-1 border-l-2 bg-surface py-1 pl-3 text-body text-ink";

/**
 * `ui.NoticeBox` without the ⓘ, for a page a stranger opens: the ⓘ brings its floating panel's
 * whole library with it, and the sign-in, error and public pages never show one.
 */
export function PlainNotice({
  tone,
  title,
  children,
  action,
  tip,
  dot = false,
  role,
  className,
}: {
  tone: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  /** Draws `NoticeBox`'s ⓘ; `afterWords` when it ends the title. */
  tip?: (afterWords: boolean) => ReactNode;
  dot?: boolean;
  role?: "status" | "alert" | "note";
  className?: string;
}) {
  return (
    <div
      data-notice={tone}
      role={role}
      className={clsx(
        "flex flex-wrap items-center gap-x-4 gap-y-2 border-l-2 bg-surface py-1 pl-3 text-body text-ink",
        NOTICE_BAR[tone],
        className,
      )}
    >
      <div className="min-w-0 flex-1 basis-60 break-words">
        {/* A div, not a p: callers pass a heading (FailureScreen's <h1>), and a p cannot hold one. */}
        {title && (
          <div data-notice-title className="flex items-baseline gap-2 font-emphasis text-ink">
            {dot && <span aria-hidden className={clsx("h-2 w-2 shrink-0 rounded-full", NOTICE_DOT[tone])} />}
            <div className={clsx("min-w-0", tip && "[&>:is(h1,h2,h3,h4)]:inline")}>
              {title}
              {tip?.(true)}
            </div>
          </div>
        )}
        {children && (
          <div className={clsx("min-w-0", title ? "mt-0.5 text-ink-muted" : "text-ink")}>
            {children}
          </div>
        )}
      </div>
      {/* With no title, the ⓘ sits with the action rather than inside the sentence: its
          44px touch target would otherwise open a gap in the line it interrupts. */}
      {(action || (!title && tip)) && (
        <div className="flex w-full max-w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0">
          {!title && tip?.(false)}
          {action}
        </div>
      )}
    </div>
  );
}
