"use client";

import { useId, useState, type ComponentType, type ReactNode } from "react";
import { FileUp, Link2, MessageCircleQuestion, MessageSquareText, Tag } from "lucide-react";

import { Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { RestrictionNote } from "@/components/ui";
import { useBusinessProfile } from "@/lib/api/businessProfile";
import { useClientSession } from "@/lib/api/session";
import { isTeachingBusy, useOpenTeaching } from "@/lib/api/teach";

import { AddFile, AddLink } from "./AddDocument";
import { AddToProfile, offerChoiceLabel, useProfileWrite } from "./ProfileKnowledge";
import { TeachBox } from "./TeachBox";
import { SubmissionConsequence } from "./permissions";

/** The ways to teach. An offer and a question go into the business profile, their one home. */
type Way = "say" | "offer" | "question" | "file" | "link";

const ICONS: Record<Way, ComponentType<{ className?: string; "aria-hidden"?: boolean }>> = {
  say: MessageSquareText,
  offer: Tag,
  question: MessageCircleQuestion,
  file: FileUp,
  link: Link2,
};

/** A grey bar where words are still being read. */
const WAITING = "block max-w-full rounded bg-ink/[0.06] motion-safe:animate-pulse";

/** One way to add: icon above its label, from the top, so tiles whose labels wrap stay level; the first lies along the top until the card is wide. */
const WAY_TILE =
  "press relative flex min-h-[4.25rem] min-w-0 cursor-pointer flex-col items-start justify-start gap-1.5 rounded-xl border px-3.5 py-3 text-left text-body font-emphasis leading-snug first:col-span-2 first:min-h-12 first:flex-row first:items-center first:gap-2 @3xl:first:col-span-1 @3xl:first:min-h-[4.25rem] @3xl:first:flex-col @3xl:first:items-start @3xl:first:gap-1.5 transition-colors duration-(--duration-fast) ease-out has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-2 touch:min-h-11";
const WAY_CHOSEN = "border-brand-strong bg-brand-soft text-brand-strong forced-colors:border-4";
const WAY_OTHER = "border-line bg-surface text-ink hover:bg-ink/[0.04]";

/**
 * TEACH YOUR AGENTS: the one card for telling the agents something, on the knowledge page
 * and in an agent's Training tab alike, so an owner learns one way to teach (D-874).
 *
 * One row of five choices rather than the two stacked switches it replaced ("Write it /
 * File / Link", then "Service / Question / Something else" under the first): the nested pair
 * made the owner choose a channel before saying what they had, and hid two of the five ways
 * behind the first choice. The owner still says what it is (D-968): an offer or a question
 * is saved straight into the business profile rather than the words being guessed at.
 *
 * "Type or say it" comes first because it is the way that always works, takes a voice note,
 * and is where a teaching waiting for review is shown, so that review is never hidden
 * behind a choice the owner did not make. Every way stays mounted and the others are
 * hidden, so switching never throws away half-typed words or an upload still sending.
 */
export function AddArea({
  allowed,
  reason,
  onShowList,
  onClose,
}: {
  allowed: boolean;
  reason: string | null;
  /** Shows the list a file sent here lands in. */
  onShowList: () => void;
  /** Folds the card back into its button on a phone, with what was typed kept; absent while it holds
   *  something to check. */
  onClose?: () => void;
}) {
  const session = useClientSession();
  const profile = useBusinessProfile(session);
  const profileWrite = useProfileWrite();
  const teaching = useOpenTeaching(session);
  const status = teaching.data?.status;
  const reviewing = status === "ready" || isTeachingBusy(status);
  const [chosen, setChosen] = useState<Way>("say");
  // A teaching Pip sorted (from typed words or a file it read) is reviewed in "Type or say
  // it", so its arrival brings that way forward once; the owner may still switch away.
  const arrived = reviewing ? teaching.data?.id : undefined;
  const [shownFor, setShownFor] = useState<string | undefined>(undefined);
  if (arrived && arrived !== shownFor) {
    setShownFor(arrived);
    setChosen("say");
  }
  const way = chosen;
  const headingId = useId();

  const ways: { value: Way; label: ReactNode }[] = [
    { value: "say", label: "Type or say it" },
    {
      value: "offer",
      // The general words are for a read that failed: shown while it runs, they would change as
      // somebody is about to press them.
      label: profile.data ? (
        offerChoiceLabel(profile.data.wording)
      ) : profile.isLoading ? (
        <>
          <span className="sr-only">Loading</span>
          <span aria-hidden className={`${WAITING} my-1 h-3.5 w-28`} />
        </>
      ) : (
        "What you offer"
      ),
    },
    { value: "question", label: "Question and answer" },
    { value: "file", label: "Photo or file" },
    { value: "link", label: "Website link" },
  ];

  // Someone who can add nothing here is told so once, in place of a form that is all dead.
  if (!allowed && reason && !profileWrite.allowed) {
    return (
      <Panel>
        <section aria-labelledby={headingId} className="space-y-2">
          <h2 id={headingId} className="text-heading text-ink">
            Teach your agents
          </h2>
          <RestrictionNote reason={reason} />
        </section>
      </Panel>
    );
  }

  return (
    <Panel>
      <section aria-labelledby={headingId} className="@container">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={headingId} className="text-heading text-ink">
              Teach your agents
            </h2>
            <p className="mt-1 text-body text-ink-muted">
              Anything you would tell a new member of staff.
            </p>
          </div>
          {onClose ? (
            // The page says where it shows (`--fold`): this card is a container of its own, so its own
            // width cannot tell one column from two.
            <button
              type="button"
              className={`${TEXT_ACTION} -my-1.5 -mr-2 shrink-0 touch:-my-3 [display:var(--fold,none)]!`}
              onClick={onClose}
            >
              Close
            </button>
          ) : null}
        </div>

        <div
          role="radiogroup"
          aria-label="What do you want to add?"
          // Two columns of equal tiles (icon above the label, so a label that wraps stays aligned)
          // with the always-works way across the top; one row of five where the card is wide. It
          // goes by the card's own width: the page's side column is as narrow as a phone.
          className="mt-4 grid grid-cols-2 gap-2 @3xl:grid-cols-5"
        >
          {ways.map(({ value, label }) => {
            const Icon = ICONS[value];
            const on = way === value;
            return (
              <label
                key={value}
                className={`${WAY_TILE} ${on ? WAY_CHOSEN : WAY_OTHER}`}
              >
                <input
                  type="radio"
                  name={headingId}
                  value={value}
                  checked={on}
                  onChange={() => setChosen(value)}
                  className="sr-only"
                />
                <Icon
                  aria-hidden
                  className={`size-[18px] shrink-0 ${on ? "text-brand-strong" : "text-ink-muted"}`}
                />
                <span className="min-w-0">{label}</span>
              </label>
            );
          })}
        </div>

        <div className="mt-5">
          <div hidden={way !== "say"}>
            <TeachBox allowed={allowed} reason={reason} />
          </div>
          <div hidden={way !== "offer"}>
            {profileWrite.reason ? (
              <RestrictionNote reason={profileWrite.reason} />
            ) : (
              <AddToProfile kind="offer" allowed={profileWrite.allowed} />
            )}
          </div>
          <div hidden={way !== "question"}>
            {profileWrite.reason ? (
              <RestrictionNote reason={profileWrite.reason} />
            ) : (
              <AddToProfile kind="question" allowed={profileWrite.allowed} />
            )}
          </div>
          <div hidden={way !== "file"}>
            <AddFile allowed={allowed} onShowList={onShowList} />
          </div>
          <div hidden={way !== "link"}>
            <AddLink allowed={allowed} reason={reason} />
          </div>
        </div>

        <div className="mt-5 border-t border-line pt-3">
          <SubmissionConsequence />
        </div>
      </section>
    </Panel>
  );
}
