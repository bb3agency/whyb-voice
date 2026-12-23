"use client";

import { useId } from "react";

import { FieldMessage, type FormValidation } from "@/components/formValidation";
import type { SignupTerms } from "@/lib/api/signup";

/** The ticks' names: the request fields they fill, so a server refusal lands beside them. */
export const AGREEMENTS_TICK = "agreements";
export const PLEDGE_TICK = "pledge";

const TICK_CLASS =
  "mt-0.5 aria-invalid:outline-2 aria-invalid:-outline-offset-1 aria-invalid:outline-danger";
const LINK_CLASS =
  "inline-flex min-h-6 items-center rounded-sm text-meta text-brand-strong underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 dark:text-brand-bright";

/**
 * THE TWO PROMISES A NEW OWNER MAKES, AS TWO TICKS (D-855: nothing hidden, nothing bundled).
 *
 * The agreements tick's label IS the server's acceptance statement, the wording whose version
 * the ledger records, with each document a link to read it in full. The pledge is printed
 * whole, above its own tick. Neither is pre-ticked,
 * and the form sends nothing until both are ticked.
 *
 * The links sit outside the `<label>`: a link inside a label is a second control in the
 * checkbox's name, and a tap on it would tick the box.
 */
export function SignupTicks({
  terms,
  agreed,
  pledged,
  onAgreed,
  onPledged,
  valid,
  serverMessage,
}: {
  terms: SignupTerms;
  agreed: boolean;
  pledged: boolean;
  onAgreed: (on: boolean) => void;
  onPledged: (on: boolean) => void;
  valid: FormValidation;
  /** The server's message for a tick, when its refusal named one. */
  serverMessage: (field: string) => string | undefined;
}) {
  const pledgeTitle = useId();
  return (
    <fieldset className="space-y-5 border-t border-line pt-5">
      <legend className="sr-only">Before we set it up</legend>

      <div className="space-y-1.5">
        <label className="flex items-start gap-3 text-body text-ink touch:-my-2 touch:py-2.5">
          <input
            type="checkbox"
            required
            checked={agreed}
            onChange={(event) => onAgreed(event.target.checked)}
            className={TICK_CLASS}
            {...valid.field(AGREEMENTS_TICK, "Tick to accept the agreements.")}
          />
          <span>{terms.acceptance_statement}</span>
        </label>
        <div className="pl-7 touch:pl-9">
          {valid.error(AGREEMENTS_TICK) ?? <ServerMessage text={serverMessage(AGREEMENTS_TICK)} />}
        </div>
        <ul className="flex flex-wrap gap-x-4 pl-7 touch:pl-9">
          {terms.documents.map((doc) => (
            <li key={doc.slug}>
              <a href={doc.href} target="_blank" rel="noreferrer" className={LINK_CLASS}>
                {doc.title}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-3">
        {/* All of it is here to read, in a box of its own height, so the button under it is not a
            page away. The server separates the pledge and the disclosure with a blank line (D-762). */}
        <div
          role="group"
          aria-labelledby={pledgeTitle}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a region that scrolls must take focus, or no key can scroll it (WCAG 2.1.1)
          tabIndex={0}
          className="max-h-44 overflow-y-auto overscroll-auto rounded-lg border border-line bg-app px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <p id={pledgeTitle} className="text-meta font-semibold text-ink">
            The no-cold-calls pledge
          </p>
          <blockquote className="mt-1 whitespace-pre-line text-meta text-ink-muted">{terms.pledge_text}</blockquote>
        </div>
        <label className="flex items-start gap-3 text-body text-ink touch:-my-2 touch:py-2.5">
          <input
            type="checkbox"
            required
            checked={pledged}
            onChange={(event) => onPledged(event.target.checked)}
            className={TICK_CLASS}
            {...valid.field(PLEDGE_TICK, "Tick to take the pledge.")}
          />
          <span>I take this pledge for my business.</span>
        </label>
        <div className="pl-7 touch:pl-9">
          {valid.error(PLEDGE_TICK) ?? <ServerMessage text={serverMessage(PLEDGE_TICK)} />}
        </div>
      </div>
    </fieldset>
  );
}

function ServerMessage({ text }: { text: string | undefined }) {
  const id = useId();
  if (!text) return null;
  return <FieldMessage id={id}>{text}</FieldMessage>;
}
