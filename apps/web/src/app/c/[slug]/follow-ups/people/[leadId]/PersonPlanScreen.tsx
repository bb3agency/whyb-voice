"use client";

import {
  CalendarCheck,
  ChevronRight,
  Clock,
  Flag,
  Hourglass,
  Inbox,
  MessageCircle,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { ActionButton, useActionFeedback, useOnePress } from "@/components/arc/feedback";
import { CardName, LightBand, LightTile, PlainCard } from "@/components/console/lightCards";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { RingButton } from "@/components/ringButton";
import { MonoValue, ProblemNotice, RestrictionNote, SECONDARY_BUTTON, formatIST, formatPhone } from "@/components/ui";
import {
  isNextChanged,
  useCallPersonNow,
  useFollowUpPerson,
  usePersonHandled,
  type CallNowAnswer,
  type FollowUpPlan,
  type PlanAfter,
  type PlanEvent,
} from "@/lib/api/followUpPeople";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { useLeadCaptured } from "@/lib/api/leadFields";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { whenWord } from "@/lib/dayWords";
import { scriptLang } from "@/lib/languageNames";
import { capturedValue } from "@/lib/leadLabels";
import type { Place } from "@/lib/places";
import { useNow } from "@/lib/useNow";

import { RecordLoading } from "../../../ClientPageTop";
import { NextPill } from "../../PeopleList";
import { chipOf, nextChip, whyLine } from "../../peopleCopy";
import { TrialNotice } from "../../TrialNotice";
import { StopPersonDialog, plannedToStop } from "../../stopPerson";
import { ChangeNext } from "./ChangeNext";
import { afterWords, happenedWords, holdsTheRest, movedWords, nextHeadline } from "./planCopy";

/** How many of their own details stand under the name; the rest are on their page. */
const DETAILS = 3;

/**
 * ONE PERSON'S PLAN (D-1418).
 *
 * PRIMARY JOB: see the one next thing for this person, and call now, change it or stop it.
 *
 * What was captured, the calls and the notes are their own page's (`/leads/{id}`), linked both ways.
 */
export function PersonPlanScreen({ leadId }: { leadId: string }) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const slug = session.orgSlug;
  const me = useMe(session);
  const now = useNow();
  const refused = me.data !== undefined && !me.data.permissions.includes("leads:read");
  const read = useFollowUpPerson(session, leadId, !refused);
  const write = useWriteAccess(session, "leads:dispatch", "change what comes next");
  const plan = read.data;

  // A person is never named to the assistant: their id, and how things stand.
  useCopilotSurface({
    route: "/c/{slug}/follow-ups/people/{leadId}",
    title: `What comes next for one ${own.person}`,
    realm: "client",
    fields: [],
    facts: [
      { key: "state", label: "What is on screen", value: plan ? "their plan has loaded" : read.error ? "their plan failed to load" : "still loading" },
      { key: "lead_id", label: "Lead id", value: leadId },
      ...(plan
        ? [
            { key: "next", label: "What is next", value: plan.next ? `a ${plan.next.by === "call" ? "call" : "WhatsApp"} on ${formatIST(plan.next.at)} IST, for: ${plan.next.purpose}` : "nothing is planned" },
            { key: "view", label: "Where they stand", value: plan.person?.view ?? "in no Follow-up" },
          ]
        : []),
      { key: "can_change", label: "Can this person change it?", value: write.allowed ? "yes" : "no" },
    ],
    apply: noFill,
  });

  if (refused) {
    return (
      <Panel>
        <RestrictionNote reason="Follow-ups are for those who may see the people you call. Ask your owner." />
      </Panel>
    );
  }
  const back = { href: href(`/c/${slug}/follow-ups`), label: "All Follow-ups" };
  if (!plan) {
    if (!read.error) return <RecordLoading list="follow-ups" />;
    return (
      <PageStack>
        <PageTop back={back} title={own.Person} />
        <Panel>
          <ProblemNotice what="What comes next for them did not load." error={read.error} onRetry={() => void read.refetch()} />
        </Panel>
      </PageStack>
    );
  }
  const name = plan.name ?? formatPhone(plan.phone_e164);
  return (
    <PageStack>
      <PageTop
        back={back}
        title={name}
        summary={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {plan.name ? <MonoValue className="text-ink">{formatPhone(plan.phone_e164)}</MonoValue> : null}
            <RingButton phone={plan.phone_e164} />
            <Details leadId={leadId} />
          </span>
        }
        actions={
          <Link href={href(`/c/${slug}/leads/${leadId}`)} className={SECONDARY_BUTTON}>
            <UserRound aria-hidden className="size-4" />
            Open their page
          </Link>
        }
      />
      <div className="space-y-4">
        <ReadAgainFailed what="What comes next did not load again." read={read} />
        <RestrictionNote reason={write.reason} />
        <TrialNotice />
        <NextTile plan={plan} leadId={leadId} name={name} canChange={write.allowed} now={now} />
        <div className={`grid grid-cols-1 items-start gap-4 ${plan.after.length > 0 || plan.held.length > 0 ? "lg:grid-cols-2" : ""}`}>
          <Happened plan={plan} leadId={leadId} now={now} />
          <div className="space-y-4 empty:hidden">
            {plan.after.length > 0 ? <ComesAfter plan={plan} name={name} now={now} /> : null}
            {plan.held.length > 0 ? <AlsoPlanned plan={plan} now={now} /> : null}
          </div>
        </div>
      </div>
    </PageStack>
  );
}

/** A few of the details the business notes of them. Left out quietly when they do not load: their own
 *  page is where they are read and corrected. */
function Details({ leadId }: { leadId: string }) {
  const { session } = useClientRealm();
  const fields = useLeadCaptured(session, leadId).data?.fields ?? [];
  const given = fields.flatMap((field) => {
    const value = field.current && field.key !== "name" ? capturedValue(field) : null;
    return value ? [`${field.label}: ${value}`] : [];
  });
  return (
    <>
      {given.slice(0, DETAILS).map((words) => (
        <span key={words} className="line-clamp-2 min-w-0 max-w-full [overflow-wrap:anywhere]">
          {words}
        </span>
      ))}
    </>
  );
}

function NextTile({ plan, leadId, name, canChange, now }: { plan: FollowUpPlan; leadId: string; name: string; canChange: boolean; now: number }) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const slug = session.orgSlug;
  const [open, setOpen] = useState<"change" | "stop" | null>(null);
  const call = useCallPersonNow(session, leadId);
  const calling = useActionFeedback(call, { errorDisplay: "inline" });
  const onePress = useOnePress();
  const handled = usePersonHandled(session);
  const handling = useActionFeedback(handled, { errorTitle: "Could not take them off", successToast: "Taken off Needs you" });
  const { next, said, person } = plan;
  const rung = call.data && call.data.status !== "blocked" ? call.data : null;
  const needs = person?.needs ?? null;
  const Icon = next === null ? Clock : next.by === "call" ? Phone : MessageCircle;
  const stops = plannedToStop(plan).length > 0 || person?.view === "next" || person?.view === "waiting" || person?.booking_at != null || plan.first_call_from !== null;
  const quiet = person ? chipOf(person, own, now) : null;
  const why = person ? whyLine(person, own, now) : "";
  const moved = next ? movedWords(next) : null;

  return (
    <LightBand light="sea">
      <LightTile className="gap-x-6 gap-y-4 sm:px-6! sm:py-5! lg:flex-row! lg:items-center">
        <div className="min-w-0 flex-1">
          {needs && quiet ? (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <NextPill chip={quiet} />
              {needs.words && why ? <span className="min-w-0 text-body text-ink-muted [overflow-wrap:anywhere]">{why}</span> : null}
            </div>
          ) : null}
          <CardName icon={Icon} place="sea" heading="h2">
            Next
          </CardName>
          <p className="mt-2 text-title font-semibold text-ink [overflow-wrap:anywhere]">
            {next ? nextHeadline(next, name, now) : person?.waits && quiet ? quiet.words : plan.first_call_from ? `“${plan.first_call_from.name}” calls ${name} when their turn comes` : "Nothing is planned"}
          </p>
          {said ? (
            <p className="mt-1 text-body text-ink-muted [overflow-wrap:anywhere]">
              Said on a call:{" "}
              <Link href={href(`/c/${slug}/calls/${said.call_id}`)} className="underline underline-offset-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                <q lang={scriptLang(said.words)}>{said.words}</q>
              </Link>
            </p>
          ) : why && !needs ? (
            <p className="mt-1 text-body text-ink-muted [overflow-wrap:anywhere]">{why}</p>
          ) : null}
          {next?.follow_up ? (
            <p className="mt-1 text-body text-ink-muted">
              From{" "}
              <Link href={href(`/c/${slug}/follow-ups/${next.follow_up.id}`)} className="underline underline-offset-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                {next.follow_up.name}
              </Link>
            </p>
          ) : null}
          {plan.first_call_from && (next || person?.waits) ? (
            <p className="mt-1 text-body text-ink-muted">{`“${plan.first_call_from.name}” has still to call them, and may come first.`}</p>
          ) : null}
          {moved ? <p className="mt-1 text-body text-ink-muted">{moved}</p> : null}
          {needs?.kind === "booking" ? (
            <Link href={href(`/c/${slug}/appointments`)} className={`${TEXT_ACTION} mt-1`}>
              {`Open ${own.bookings}`}
              <ChevronRight aria-hidden className="size-4 shrink-0" />
            </Link>
          ) : next?.source === "booking" ? (
            <Link href={href(`/c/${slug}/appointments`)} className={`${TEXT_ACTION} mt-1`}>
              {`Change it with the ${own.booking}`}
              <ChevronRight aria-hidden className="size-4 shrink-0" />
            </Link>
          ) : null}
          <div aria-live="polite">
            <CallAnswer answer={call.data} />
            {call.error ? (
              <div className="mt-3">
                <ProblemNotice what={isNextChanged(call.error) ? "What comes next changed while you looked. Nobody was called." : undefined} error={call.error} />
              </div>
            ) : null}
          </div>
        </div>
        {canChange ? (
          <div className="flex flex-wrap gap-2 max-sm:flex-col max-sm:[&>button]:w-full">
            {rung ? null : (
              <ActionButton
                // A refusal is said beside it; a tick on the button would say it rang.
                status={call.data?.status === "blocked" ? "idle" : calling.status}
                retryable={calling.retryable}
                pendingLabel="Calling…"
                successLabel="Calling"
                onClick={() =>
                  onePress((release) =>
                    call.mutate({ token: next?.token ?? null }, { onError: release, onSuccess: (answer) => answer.status === "blocked" && release() }),
                  )
                }
              >
                <Phone aria-hidden className="size-4" />
                Call now
              </ActionButton>
            )}
            {next?.can.time || next?.can.call_instead ? (
              <ActionButton variant="secondary" onClick={() => setOpen("change")}>
                Change
              </ActionButton>
            ) : null}
            {stops ? (
              <ActionButton variant="secondary" onClick={() => setOpen("stop")}>
                Stop
              </ActionButton>
            ) : null}
            {needs && needs.kind !== "booking" ? (
              <ActionButton variant="secondary" status={handling.status} retryable={handling.retryable} pendingLabel="Saving…" successLabel="Done" onClick={() => handling.run(leadId)}>
                Done with them
              </ActionButton>
            ) : null}
          </div>
        ) : null}
      </LightTile>
      {open === "change" && next ? <ChangeNext leadId={leadId} next={next} onClose={() => setOpen(null)} /> : null}
      {open === "stop" ? <StopPersonDialog leadId={leadId} name={name} onClose={() => setOpen(null)} /> : null}
    </LightBand>
  );
}

/** What came of Call now: moved, on its way, or refused with the server's reason. */
function CallAnswer({ answer }: { answer: CallNowAnswer | undefined }) {
  const { session, href } = useClientRealm();
  if (!answer) return null;
  return (
    <p className="mt-3 text-body font-semibold text-ink">
      {answer.status === "moved"
        ? "Moved to now. The phone rings within a minute."
        : answer.status === "queued"
          ? "Calling them now."
          : `Not called. ${answer.reason ?? "The calling rules do not allow it now."}`}{" "}
      {answer.call_id && answer.status === "queued" ? (
        <Link href={href(`/c/${session.orgSlug}/calls/${answer.call_id}`)} className="underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
          Open the call
        </Link>
      ) : null}
    </p>
  );
}

const EVENT_LOOK: Record<PlanEvent["kind"], { icon: LucideIcon; place: Place }> = {
  arrived: { icon: Inbox, place: "festival" },
  called: { icon: Phone, place: "sea" },
  rang: { icon: PhoneIncoming, place: "sea" },
  message: { icon: MessageCircle, place: "green" },
  asked: { icon: Clock, place: "evening" },
  booking: { icon: CalendarCheck, place: "garden" },
  ended: { icon: Flag, place: "rose" },
};

/** The most the server sends (`plan.HAPPENED_MAX`): a full list may have more behind it. */
const MOST = 20;

function Happened({ plan, leadId, now }: { plan: FollowUpPlan; leadId: string; now: number }) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const events = plan.happened;
  const lastAsked = holdsTheRest(plan) ? events.findLastIndex((event) => event.kind === "asked") : -1;
  return (
    <section aria-label="What has happened" className="rounded-[1.125rem] border border-line bg-surface p-4 sm:p-5">
      <h2 className="text-heading text-ink">What has happened</h2>
      {events.length === 0 ? (
        <p className="mt-2 text-body text-ink-muted">Nothing yet.</p>
      ) : (
        <ol className="mt-3.5">
          {events.map((event, index) => {
            const { icon: Icon, place } = EVENT_LOOK[event.kind];
            const { title, line } = happenedWords(event, own, now);
            return (
              <li key={`${event.at}-${event.kind}-${index}`} className="relative flex gap-3.5 pb-4.5 before:absolute before:bottom-0 before:left-4 before:top-8 before:w-0.5 before:-translate-x-1/2 before:bg-line last:pb-0 last:before:hidden">
                <span aria-hidden data-place={place} className="grid size-8 shrink-0 place-items-center rounded-full bg-(--place-tint) text-(--place)">
                  <Icon className="size-4" />
                </span>
                <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 pt-1">
                  <p className="min-w-0 flex-auto basis-40 text-body font-semibold text-ink [overflow-wrap:anywhere]">
                    {event.call_id ? (
                      <Link href={href(`/c/${session.orgSlug}/calls/${event.call_id}`)} className="underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                        {title}
                      </Link>
                    ) : (
                      title
                    )}
                  </p>
                  <time dateTime={event.at} title={formatIST(event.at, { year: true })} className="shrink-0 text-meta text-ink-muted tabular-nums">
                    {whenWord(event.at, now)}
                  </time>
                  {line ? <p className="basis-full text-body text-ink-muted [overflow-wrap:anywhere]">{line}</p> : null}
                  {index === lastAsked ? <p className="basis-full text-body text-ink-muted">Nothing else goes out before it.</p> : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {events.length >= MOST ? (
        <Link href={href(`/c/${session.orgSlug}/leads/${leadId}`)} className={`${TEXT_ACTION} mt-3`}>
          What came before is on their page
          <ChevronRight aria-hidden className="size-4 shrink-0" />
        </Link>
      ) : null}
    </section>
  );
}

const AFTER_LOOK: Record<PlanAfter["when"], { icon: LucideIcon; place: Place }> = {
  books: { icon: CalendarCheck, place: "garden" },
  undecided: { icon: Hourglass, place: "rose" },
  no_answer: { icon: PhoneMissed, place: "sunrise" },
  wants_person: { icon: UserRound, place: "festival" },
  says_no: { icon: X, place: "sea" },
};

function ComesAfter({ plan, name, now }: { plan: FollowUpPlan; name: string; now: number }) {
  const own = useOwnWords();
  return (
    <section aria-label="What comes after that call" className="rounded-[1.125rem] border border-line bg-surface p-4 sm:p-5">
      <h2 className="text-heading text-ink">What comes after that call</h2>
      <p className="mt-0.5 text-body text-ink-muted [overflow-wrap:anywhere]">{`It depends on what ${name} says.`}</p>
      <ul className="mt-3.5 space-y-2.5">
        {plan.after.map((after) => {
          const { icon: Icon, place } = AFTER_LOOK[after.when];
          const { title, line } = afterWords(after, own, plan.next?.agent_name ?? null, now);
          return (
            <li key={after.when} data-place={place} className="flex gap-3 rounded-[0.875rem] bg-(--place-tint) px-4 py-3">
              <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-surface text-(--place)">
                <Icon className="size-4.5" />
              </span>
              <div className="min-w-0">
                <h3 className="text-body font-semibold text-ink">{title}</h3>
                <p className="text-body text-ink">{line}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What stands behind the next thing. It can change with what happens first, and says so. */
function AlsoPlanned({ plan, now }: { plan: FollowUpPlan; now: number }) {
  return (
    <PlainCard icon={Clock} place="evening" title="Also planned">
      <p className="mt-2 text-body text-ink-muted">What happens first can change or end these.</p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {plan.held.map((thing) => (
          <li key={thing.token} className="max-w-full">
            <NextPill chip={nextChip(thing, now)} />
          </li>
        ))}
      </ul>
    </PlainCard>
  );
}
