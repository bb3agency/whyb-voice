"use client";

import { Bell, ChevronRight, Hand, MessageCircle, Phone, PhoneForwarded } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";

import { PlainCard, TintCard } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { STATE_DOT, StatusPill } from "@/components/console/statusPill";
import { formatCount } from "@/components/ui";
import type { OtherFollowUp, PeopleLens, SituationStep } from "@/lib/api/followUpPeople";
import type { FollowUpSummaryOut } from "@/lib/api/followUps";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";
import { counted } from "@/lib/ownWords";
import { wordsFor } from "@/lib/plainWords";

import { STATUS_TONES, STATUS_WORDS } from "./followUpCopy";
import { NeedRow } from "./NeedRow";
import { useSituationSwitch } from "./SituationSwitch";
import { SITUATION_LOOK, changePath, fixOf, situationLine, situationName, stepSpoken, stepWord } from "./situationCopy";
import type { SituationCard } from "./useSituationCards";

/** What runs by itself: a card for each situation this business has. */
export function SituationCards({
  cards,
  others,
  canChange,
  canChangeBookings,
  onTrial,
  onShow,
}: {
  cards: readonly SituationCard[];
  others: readonly OtherFollowUp[];
  canChange: boolean;
  /** The two that are Appointments' own settings are its owner's. */
  canChangeBookings: boolean;
  onTrial: boolean;
  onShow: (lens: PeopleLens) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:gap-4 @4xl:grid-cols-3">
      {cards.map((card) => (
        <OneCard
          key={card.situation.key}
          card={card}
          others={others}
          allowed={card.situation.managed_in === "appointments" ? canChangeBookings : canChange}
          onTrial={onTrial}
          onShow={onShow}
        />
      ))}
    </div>
  );
}

function OneCard({
  card,
  others,
  allowed,
  onTrial,
  onShow,
}: {
  card: SituationCard;
  others: readonly OtherFollowUp[];
  allowed: boolean;
  onTrial: boolean;
  onShow: (lens: PeopleLens) => void;
}) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const { situation, steps, needs, followUp } = card;
  const { toggle, said, dialog } = useSituationSwitch(situation, { allowed, waits: needs.length > 0, others });
  const { icon, place } = SITUATION_LOOK[situation.key];
  const name = situationName(situation.key, own);
  const fixes = needs.flatMap((need) => fixOf(need, situation, onTrial) ?? []);
  return (
    <TintCard
      icon={icon}
      place={place}
      title={name}
      end={
        situation.can_switch ? (
          toggle
        ) : situation.on ? (
          <span className="shrink-0 rounded-full bg-surface px-2.5 py-0.5 text-meta font-semibold text-ink">Always on</span>
        ) : null
      }
    >
      <p className="mt-2.5 text-body text-ink">
        {/* With reminders off for every client, only the message as they book is left, and it has its own switch. */}
        {situation.key === "booked" && !situation.can_switch && steps.length === 0 ? "The message at once is turned on with the bookings." : situationLine(situation.key, steps, own)}
      </p>
      <StepTrack steps={steps} />
      {fixes.map((fix) => (
        <div key={fix.label} className="mt-3">
          <NeedRow fix={fix} on={situation.on} />
        </div>
      ))}
      {followUp?.has_unpublished_changes ? (
        <p className="mt-3 text-meta text-ink">
          {situation.on || followUp.status === "draft" ? "It has changes not published yet." : "It has unpublished changes. Switching it on publishes them."}
        </p>
      ) : null}
      {said}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 pt-3">
        {situation.people > 0 ? (
          <button
            type="button"
            className={`${TEXT_ACTION} font-normal! text-ink-muted!`}
            aria-label={`${name}: see ${counted(formatCount(situation.people), situation.people, own.person, own.people)}`}
            onClick={() => onShow({ view: "next", situation: situation.key })}
          >
            {`${counted(formatCount(situation.people), situation.people, own.person, own.people)} now`}
          </button>
        ) : (
          <span className="text-body text-ink-muted">{situation.state === "paused" ? "Paused" : situation.on ? "Nobody now" : "Off"}</span>
        )}
        <Link
          href={href(`/c/${session.orgSlug}/${changePath(situation)}`)}
          aria-label={`${allowed ? "Change" : "See"}: ${name}`}
          className={`${TEXT_ACTION} text-(--place)!`}
        >
          {allowed ? "Change" : "See it"}
          <ChevronRight aria-hidden className="size-4 shrink-0" />
        </Link>
      </div>
      {dialog}
    </TintCard>
  );
}

/** The steps as marks on a line, each under its time. */
export function StepTrack({ steps }: { steps: readonly SituationStep[] }) {
  if (steps.length === 0) return null;
  return (
    <ol aria-label="What goes out" className="mb-1 mt-3.5 flex flex-wrap items-start gap-y-2">
      {steps.map((step, index) => {
        const Icon = step.when === "told" ? Bell : step.by === "call" ? (step.if_no_answer ? PhoneForwarded : Phone) : MessageCircle;
        return (
          <Fragment key={index}>
            <li className="flex items-start">
              {index > 0 ? <span aria-hidden className="mt-3.75 h-0.5 w-5 shrink-0 bg-(--place) opacity-30" /> : null}
              <span className="grid w-14 justify-items-center gap-1">
                <span aria-hidden className="grid size-8 place-items-center rounded-full bg-surface text-(--place)">
                  <Icon className="size-4" />
                </span>
                <span aria-hidden className="text-center text-meta leading-4 text-ink-muted">
                  {stepWord(step)}
                </span>
                <span className="sr-only">{stepSpoken(step)}</span>
              </span>
            </li>
          </Fragment>
        );
      })}
    </ol>
  );
}

/** The stop rule, true of every Follow-up and of no setting. */
export function StopLine() {
  const own = useOwnWords();
  return (
    <p className="mt-4 flex items-start gap-2.5 text-body text-ink-muted">
      <Hand aria-hidden className="mt-1 size-4 shrink-0" />
      {/* Nobody is told of a booking in a business that takes none. */}
      <span>{`Follow-ups stop for ${own.aPerson} the moment they ${own.takesBookings ? `book ${own.aBooking}, ` : ""}say no or ask for you.`}</span>
    </p>
  );
}

/** Every Follow-up that is none of the cards, under its own name. */
export function OtherFollowUps({ others, list }: { others: readonly OtherFollowUp[]; list: readonly FollowUpSummaryOut[] | undefined }) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  if (others.length === 0) return null;
  return (
    <div className="mt-4">
      <PlainCard icon={PhoneForwarded} place="green" title="Your other Follow-ups" heading="h3">
        <ul aria-label="Your other Follow-ups" className="mt-2 divide-y divide-line">
          {others.map((other) => {
            const row = list?.find((item) => item.id === other.id);
            const inIt = row ? row.counts.running + row.counts.waiting : 0;
            const path = `/c/${session.orgSlug}/follow-ups/${other.id}`;
            return (
              <li key={other.id} className="relative flex flex-wrap items-center gap-x-4 gap-y-1.5 py-3 last:pb-0">
                <div className="min-w-0 flex-auto basis-56">
                  <Link
                    href={href(path)}
                    className="text-body font-semibold text-ink underline-offset-2 [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-brand"
                  >
                    {other.name}
                  </Link>
                  <p className="text-body text-ink-muted">{other.starts_when}</p>
                  {row?.has_unpublished_changes && other.status !== "draft" ? <p className="text-meta text-warn">Changes not published</p> : null}
                </div>
                {inIt > 0 ? (
                  <Link href={href(`${path}?people=now`)} className={`${TEXT_ACTION} relative z-raised font-normal! text-ink-muted!`}>
                    {`${counted(formatCount(inIt), inIt, own.person, own.people)} now`}
                  </Link>
                ) : null}
                <StatusPill tone={lookup(STATUS_TONES, other.status) ?? "neutral"} dot={other.status === "draft" ? STATE_DOT.draft : undefined}>
                  {wordsFor(STATUS_WORDS, other.status)}
                </StatusPill>
              </li>
            );
          })}
        </ul>
      </PlainCard>
    </div>
  );
}
