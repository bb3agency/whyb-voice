"use client";

/**
 * The two whole-screen global states this app had none of: a crash, and an address that
 * does not exist.
 *
 * ## Why a component rather than four copies
 *
 * There are five call sites — `app/error.tsx`, `app/global-error.tsx`, `app/not-found.tsx`
 * and the two realm boundaries — and they differ ONLY in which exits they offer and, for
 * `global-error`, in the fact that it has to carry its own `<html>`. Everything else (the
 * copy discipline, the support reference, the retry control, the heading structure) is one
 * job, and this repo's own history says what happens when a shell is copied instead of
 * extracted: `navDrawer.tsx:59-65` records the second modal shipping without the focus trap
 * the first one had.
 *
 * ## It follows the house error doctrine rather than inventing one
 *
 * BUILD-LOG §52 — *loading is a skeleton, failure is a refusal, and neither is a number, a
 * state, or an empty state* — is enforced across 71 screens by `tests/surfaceStatesGuard`.
 * The unanticipated failure path had nothing at all, which is the one place a plausible
 * zero was never at risk and a plausible SILENCE was. So: a crash renders a refusal in the
 * same `NoticeBox tone="stop"` vocabulary the anticipated failures use, and it says which
 * screen it is talking about.
 *
 * An `ApiProblem` thrown during render is unwrapped rather than flattened, for
 * `ProblemNotice`'s reason: the API distinguishes a compliance refusal from a transient
 * failure with `retryable` + `remediation` + `trace_id`, and "something went wrong" would
 * turn a compliance gate into a bug report. When one carries a `trace_id`, or Next carries
 * an `error.digest`, it is shown as a quotable SUPPORT REFERENCE — that is the string an
 * operator greps the server log for, and it is the only reason a user has to read anything
 * technical on this screen.
 *
 * ## What is NEVER shown
 *
 * `error.message` from anything that is not an `ApiProblem`, and `error.stack`, ever.
 * CLAUDE.md: user-safe messages, no internals. In production Next already strips a server
 * error's message to a digest, but a CLIENT-side throw keeps its real message —
 * `undefined is not a function`, a module path, sometimes a URL — and that is exactly the
 * text a user cannot act on and an attacker can. It goes to `console.error` instead, which
 * is where an operator's browser-side collector picks it up, and the user gets a sentence
 * about what to do next.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";

import Link from "next/link";

import { INLINE_LINK } from "@/components/authn/fields";
import { BrandWordmark } from "@/components/brand";
import { ActionButton } from "@/components/arc/feedback";
import { useUnderPageTop } from "@/components/console/pageTop";
import { DisconnectedCall } from "@/components/illustration/disconnectedCall";
import { MonoValue, NoticeBox, PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui";
import { recoverFromMissingChunk } from "@/components/UpdateWatcher";
import { ApiProblem } from "@/lib/api/client";
import { SIGNUP_CONTACT_EMAIL } from "@/lib/signupConfig";

/** One way out of this screen. The first is rendered as the primary action. */
export interface Exit {
  href: string;
  label: string;
}

/**
 * What a user is told about a crash, derived from what the failure actually is.
 *
 * Exported for the test, which is the point: the rule "never render a raw error message"
 * is only a rule if something asserts it, and asserting it through a rendered tree makes
 * the assertion about the tree. Here it is a pure function over the thrown value.
 */
export function failureCopy(error: unknown): {
  detail: string;
  remediation: string | null;
  reference: string | null;
} {
  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? String((error as { digest?: unknown }).digest ?? "")
      : "";

  if (error instanceof ApiProblem) {
    return {
      // Server-authored, user-facing text: this is the RFC-9457 `detail` the API wrote for
      // a person to read, and every screen in the app already renders it.
      detail: error.message,
      remediation: error.remediation ?? null,
      reference: error.traceId ?? (digest || null),
    };
  }

  return {
    // Every heading above this already says the screen stopped; the detail adds what did not.
    detail: "What was saved is safe. Anything typed and not yet saved has to be typed again.",
    remediation: "Try again. If it keeps happening, contact us.",
    reference: digest || null,
  };
}

/**
 * The frame both states sit in: centred, readable, and correct inside a shell or without one.
 * `logo` where no shell is drawn round it: nothing else on the page says whose it is. A
 * picture rather than a link, because the exits below hold the way to the homepage.
 */
function Frame({ children, logo }: { children: ReactNode; logo: boolean }) {
  return (
    <div className="flex min-h-full w-full flex-1 flex-col items-center justify-center px-4 py-12 sm:px-6">
      {logo ? <BrandWordmark height={36} className="mb-6" /> : null}
      <div data-failure-sheet className="w-full max-w-xl text-center">
        {children}
      </div>
    </div>
  );
}

/** The exits, as buttons. First is primary; on a phone they stand full width, one under another. */
function Exits({ exits, before }: { exits: Exit[]; before?: ReactNode }) {
  return (
    <div className="mt-6 flex flex-col gap-2 *:justify-center sm:flex-row sm:flex-wrap sm:justify-center">
      {before}
      {exits.map((exit, i) => (
        <Link key={exit.href} href={exit.href} className={i === 0 && !before ? PRIMARY_BUTTON : SECONDARY_BUTTON}>
          {exit.label}
        </Link>
      ))}
    </div>
  );
}

/** "contact us" in a sentence, as the link to our mailbox. */
function WithContactLink({ text }: { text: string }) {
  const [before, after] = text.split("contact us");
  if (after === undefined) return text;
  return (
    <>
      {before}
      <a href={`mailto:${SIGNUP_CONTACT_EMAIL}`} className={`${INLINE_LINK} whitespace-nowrap`}>
        contact us
      </a>
      {after}
    </>
  );
}

/** Long enough to see that the press was taken: a render that fails again does so at once. */
const RETRY_WAIT_MS = 600;
/**
 * When "Try again" was last pressed. A page that stops again draws this screen anew, so what
 * the press came to cannot be kept in the component.
 */
let retriedAt = 0;

/**
 * "Try again" on a page that stopped. The first press draws the page again; if that stopped
 * too, the next one loads it afresh, because what it stopped on may be held in memory.
 */
function RetryPage({ again, reset }: { again: boolean; reset: () => void }) {
  const [waiting, setWaiting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (again) button.current?.focus();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [again]);
  return (
    <ActionButton
      ref={button}
      status={waiting ? "pending" : "idle"}
      pendingLabel="Trying again…"
      onClick={() => {
        setWaiting(true);
        timer.current = setTimeout(() => {
          retriedAt = Date.now();
          if (again) window.location.reload();
          else {
            setWaiting(false);
            reset();
          }
        }, RETRY_WAIT_MS);
      }}
    >
      Try again
    </ActionButton>
  );
}

/**
 * A crash, rendered as a refusal.
 *
 * `reset` is Next's error-boundary reset (it re-renders the boundary's subtree). It is
 * OPTIONAL because `global-error` and a static render both have call sites without one, and
 * a "Try again" button that cannot try again is worse than no button.
 */
export function FailureScreen({
  heading,
  error,
  reset,
  exits,
}: {
  heading: string;
  error: unknown;
  reset?: () => void;
  exits: Exit[];
}) {
  const { detail, remediation, reference } = failureCopy(error);
  // A deploy removed the code file this page asked for: reload once onto the new build
  // rather than show a crash for what is only a stale page (global rule 8).
  useEffect(() => {
    recoverFromMissingChunk(error);
  }, [error]);
  // Read once: this screen is drawn anew each time the page stops.
  const [again] = useState(() => Date.now() - retriedAt < 5_000);
  const inShell = useUnderPageTop();
  const Heading = inShell ? "h2" : "h1";
  return (
    <Frame logo={!inShell}>
      <NoticeBox
        tone="stop"
        className="text-left"
        title={<Heading className="text-base font-semibold">{heading}</Heading>}
      >
        {again && reset ? (
          <p role="alert" className="mt-1">
            It stopped again.
          </p>
        ) : null}
        <p className="mt-1">{detail}</p>
        {remediation && (
          <p className="mt-2">
            <WithContactLink text={remediation} />
          </p>
        )}
        {reference && (
          <p className="mt-3 text-xs">
            Error code <MonoValue>{reference}</MonoValue>
          </p>
        )}
      </NoticeBox>
      <Exits
        exits={exits}
        before={
          reset && <RetryPage again={again} reset={reset} />
        }
      />
    </Frame>
  );
}

/**
 * An address that does not answer.
 *
 * The copy is deliberately in plain language and deliberately NOT "Error 404: NOT_FOUND":
 * the reader is as likely to be a procurement reviewer following a stale legal link, or an
 * owner who typed a slug wrong, as an engineer. It says what happened, that nothing is
 * broken, and where to go — and the illustration says the same thing a second way for a
 * reader who is scanning rather than reading. The figure is `aria-hidden`; delete it and
 * the page still says everything it needs to.
 */
export function NotFoundScreen({
  heading = "This page does not exist.",
  detail,
  exits,
}: {
  heading?: string;
  detail: string;
  exits: Exit[];
}) {
  return (
    <Frame logo>
      <DisconnectedCall className="mx-auto -mt-4 h-40 w-auto max-w-[240px]" />
      <h1 className="mt-2 text-balance text-title text-ink">{heading}</h1>
      <p className="mt-2 text-body text-ink-muted">{detail}</p>
      <Exits exits={exits} />
    </Frame>
  );
}
