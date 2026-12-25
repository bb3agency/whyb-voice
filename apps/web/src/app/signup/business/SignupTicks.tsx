"use client";

import { useId } from "react";

import { PROMISES, PROMISES_TITLE } from "@/components/authn/setupFrame";
import { PART } from "@/components/onboarding/stage";
import { FieldMessage, type FormValidation } from "@/components/formValidation";
import type { SignupTerms } from "@/lib/api/signup";

/** The ticks' names: the request fields they fill, so a server refusal lands beside them. */
export const AGREEMENTS_TICK = "agreements";
export const PLEDGE_TICK = "pledge";

const TICK_CLASS = "mt-0.5 aria-invalid:outline-2 aria-invalid:-outline-offset-1 aria-invalid:outline-danger";
const LINK_CLASS =
  "rounded-sm text-ink underline decoration-ink-faint underline-offset-2 hover:text-brand-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand";

/**
 * THE TWO PROMISES A NEW OWNER MAKES, AS TWO TICKS (D-855: nothing hidden, nothing bundled).
 *
 * The agreements tick's label IS the server's acceptance statement, the wording whose version
 * the ledger records, with each document a link to read it in full. The pledge is printed
 * whole, above its own tick. Neither is pre-ticked,
 * and the form sends nothing until both are ticked.
 *
 * Each document is a link where the statement names it. The words round the links are the tick's
 * labels, and the links are not in one: a link inside a label is a second control, and a tap on it
 * would tick the box. The box is named by the whole statement as the server wrote it.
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
  const agree = valid.field(AGREEMENTS_TICK, "Tick to accept the agreements.");
  const newTab = useId();
  const parts = statementParts(terms);
  return (
    <div className={PROMISES}>
      <fieldset className="space-y-6">
        <legend className="sr-only">{PROMISES_TITLE}</legend>

        <div>
          <div className="flex items-start gap-3 text-base leading-6 text-ink">
            <input
              type="checkbox"
              required
              checked={agreed}
              onChange={(event) => onAgreed(event.target.checked)}
              className={TICK_CLASS}
              {...agree}
              aria-label={terms.acceptance_statement}
            />
            <p className="min-w-0 text-pretty">
              {parts.map((part, index) =>
                part.href ? (
                  <a key={index} href={part.href} target="_blank" rel="noreferrer" aria-describedby={newTab} className={LINK_CLASS}>
                    {part.text}
                  </a>
                ) : (
                  <label key={index} htmlFor={agree.id} className="cursor-pointer">
                    {part.text}
                  </label>
                ),
              )}
            </p>
          </div>
          <span id={newTab} hidden>
            Opens in a new tab
          </span>
          <div className="pl-7 touch:pl-9">
            {valid.error(AGREEMENTS_TICK) ?? <ServerMessage text={serverMessage(AGREEMENTS_TICK)} />}
            <Unnamed terms={terms} describedBy={newTab} />
          </div>
        </div>

        {/* One paper: the pledge to read, and its tick on the strip at the foot, where a paper is
          signed. All of the words are here, in a box of its own height, so the button under it is not
          a page away. */}
        <div>
          <div className={"overflow-hidden rounded-2xl border border-line bg-surface has-[[aria-invalid=true]]:border-danger"}>
            <div
              role="group"
              aria-labelledby={pledgeTitle}
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a region that scrolls must take focus, or no key can scroll it (WCAG 2.1.1)
              tabIndex={0}
              className="max-h-40 overflow-y-auto overscroll-auto px-4 py-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand sm:px-5"
            >
              <p id={pledgeTitle} className={PART}>
                The no-cold-calls pledge
              </p>
              {/* The server separates the pledge and the disclosure with a blank line (D-762). */}
              <blockquote className="mt-1 whitespace-pre-line text-pretty text-sm leading-5 text-ink-muted">
                {terms.pledge_text}
              </blockquote>
            </div>
            <label className="flex min-h-11 items-start gap-3 border-t border-line px-4 py-3.5 text-base leading-6 text-ink sm:px-5">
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
          </div>
          {valid.error(PLEDGE_TICK) ?? <ServerMessage text={serverMessage(PLEDGE_TICK)} />}
        </div>
      </fieldset>
    </div>
  );
}

/** The statement, cut where it names a document. */
function statementParts(terms: SignupTerms): { text: string; href?: string }[] {
  let parts: { text: string; href?: string }[] = [{ text: terms.acceptance_statement }];
  for (const doc of terms.documents) {
    parts = parts.flatMap((part) => {
      const at = part.href ? -1 : part.text.indexOf(doc.title);
      if (at < 0) return [part];
      return [
        { text: part.text.slice(0, at) },
        { text: doc.title, href: doc.href },
        { text: part.text.slice(at + doc.title.length) },
      ].filter((piece) => piece.text !== "");
    });
  }
  return parts;
}

/** A document the statement does not name in its own title still has to be there to read. */
function Unnamed({ terms, describedBy }: { terms: SignupTerms; describedBy: string }) {
  const rest = terms.documents.filter((doc) => !terms.acceptance_statement.includes(doc.title));
  if (rest.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-x-5 text-base">
      {rest.map((doc) => (
        <li key={doc.slug}>
          <a href={doc.href} target="_blank" rel="noreferrer" aria-describedby={describedBy} className={LINK_CLASS}>
            {doc.title}
          </a>
        </li>
      ))}
    </ul>
  );
}

function ServerMessage({ text }: { text: string | undefined }) {
  const id = useId();
  if (!text) return null;
  return <FieldMessage id={id}>{text}</FieldMessage>;
}
