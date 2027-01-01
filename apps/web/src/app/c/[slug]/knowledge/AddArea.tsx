"use client";

import { Camera, CircleQuestionMark, Globe, MessageSquareText, Tag, X, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";

import { LightBand, LightTile } from "@/components/console/lightCards";
import { Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { RestrictionNote } from "@/components/ui";
import { useBusinessProfile } from "@/lib/api/businessProfile";
import { useClientSession } from "@/lib/api/session";
import { isTeachingBusy, useOpenTeaching } from "@/lib/api/teach";
import type { Place } from "@/lib/places";

import { AddFile, AddLink } from "./AddDocument";
import type { TeachWay } from "./FirstDay";
import { AddToProfile, offerChoiceLabel, useProfileWrite } from "./ProfileKnowledge";
import { TeachBox } from "./TeachBox";
import { SubmissionConsequence } from "./permissions";

/** The ways to teach. An offer and a question go into the business details, their one home. */
type Way = Exclude<TeachWay, "speak">;

const LOOK: Record<Way, { icon: LucideIcon; place: Place }> = {
  say: { icon: MessageSquareText, place: "garden" },
  offer: { icon: Tag, place: "sunrise" },
  question: { icon: CircleQuestionMark, place: "evening" },
  file: { icon: Camera, place: "festival" },
  link: { icon: Globe, place: "sea" },
};

/** A grey bar where words are still being read. */
const WAITING = "block max-w-full rounded bg-ink/[0.06] motion-safe:animate-pulse";

/**
 * TEACH YOUR AGENTS: the one card for telling the agents something, over whichever part of Knowledge is
 * open, once its button is pressed (D-874).
 *
 * One row of five choices: the owner says what it is they have (D-968) before how to send it, so an
 * offer or a question is saved straight into the business details rather than the words being guessed at.
 *
 * "Type or say it" comes first because it is the way that always works, takes a voice note, and is where
 * a teaching waiting for review is shown. Every way stays mounted and the others are hidden, so
 * switching never throws away half-typed words or an upload still sending.
 */
export function AddArea({
  allowed,
  reason,
  way,
  onWay,
  onShowList,
  onClose,
}: {
  allowed: boolean;
  reason: string | null;
  way: TeachWay;
  onWay: (way: TeachWay) => void;
  /** Shows the list a file sent here lands in. */
  onShowList: () => void;
  /** Puts the card back behind its button, with what was typed kept; absent while it holds something to
   *  check. */
  onClose?: () => void;
}) {
  const session = useClientSession();
  const profile = useBusinessProfile(session);
  const profileWrite = useProfileWrite();
  const teaching = useOpenTeaching(session);
  const status = teaching.data?.status;
  const reviewing = status === "ready" || isTeachingBusy(status);
  // A teaching Pip sorted (from typed words or a file it read) is reviewed in "Type or say it", so its
  // arrival brings that way forward once; the owner may still switch away.
  const arrived = reviewing ? teaching.data?.id : undefined;
  const bring = useRef(onWay);
  bring.current = onWay;
  useEffect(() => {
    if (arrived) bring.current("say");
  }, [arrived]);
  const chosen: Way = way === "speak" ? "say" : way;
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
    { value: "question", label: "A question and its answer" },
    { value: "file", label: "A photo or file" },
    { value: "link", label: "A website" },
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

  const inDetails = (kind: "offer" | "question") =>
    profileWrite.reason ? <RestrictionNote reason={profileWrite.reason} /> : <AddToProfile kind={kind} allowed={profileWrite.allowed} />;

  return (
    <section aria-label="Teach your agents">
      <LightBand light="garden">
        <LightTile className="@container sm:px-6! sm:py-5!">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-title text-ink">
                What should your agents know?
              </h2>
              <p className="text-body text-ink-muted">Anything you would tell a new member of staff.</p>
            </div>
            {onClose ? (
              <button type="button" className={`${TEXT_ACTION} -mr-2 shrink-0`} onClick={onClose}>
                Close
                <X aria-hidden className="size-4 shrink-0" />
              </button>
            ) : null}
          </div>

          <div role="radiogroup" aria-label="What do you want to add?" className="mt-4 grid grid-cols-2 gap-2 @3xl:grid-cols-5">
            {ways.map(({ value, label }) => {
              const { icon: Icon, place } = LOOK[value];
              const on = chosen === value;
              return (
                <label
                  key={value}
                  data-place={place}
                  className={`press relative flex min-w-0 cursor-pointer flex-col items-start gap-2 rounded-[0.8125rem] px-3.5 py-3 text-left text-body font-semibold leading-snug transition-colors duration-(--duration-fast) ease-out first:max-@3xl:col-span-2 first:max-@3xl:flex-row first:max-@3xl:items-center has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-2 @3xl:min-h-24 ${
                    on ? "bg-(--place) text-surface forced-colors:border-4" : "bg-(--place-tint) text-ink hover:brightness-[0.98]"
                  }`}
                >
                  <input
                    type="radio"
                    name={headingId}
                    value={value}
                    checked={on}
                    onChange={() => onWay(value)}
                    className="sr-only"
                  />
                  <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-surface text-(--place)">
                    <Icon className="size-4.5" />
                  </span>
                  <span className="min-w-0">{label}</span>
                </label>
              );
            })}
          </div>

          <div className="mt-4">
            <div hidden={chosen !== "say"}>
              <TeachBox allowed={allowed} reason={reason} />
            </div>
            <Filled way="offer" chosen={chosen}>{inDetails("offer")}</Filled>
            <Filled way="question" chosen={chosen}>{inDetails("question")}</Filled>
            <Filled way="file" chosen={chosen}>
              <AddFile allowed={allowed} onShowList={onShowList} />
            </Filled>
            <Filled way="link" chosen={chosen}>
              <AddLink allowed={allowed} reason={reason} />
            </Filled>
          </div>

          <div className="mt-4 empty:hidden">
            <SubmissionConsequence />
          </div>
        </LightTile>
      </LightBand>
    </section>
  );
}

/** One way's form, on a card of its own colour. */
function Filled({ way, chosen, children }: { way: Way; chosen: Way; children: ReactNode }) {
  return (
    <div hidden={chosen !== way} data-place={LOOK[way].place} className="rounded-[1.125rem] bg-(--place-tint) p-4 sm:p-4.5">
      {children}
    </div>
  );
}
