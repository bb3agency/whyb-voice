"use client";

import { Bell, Check, ChevronRight, CirclePause, Hand, MessageCircle, Phone, UserRound, X } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { RowMenu, type MenuItem } from "@/components/arc/menu";
import { PressPill } from "@/components/console/pressPill";
import { turnOf } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { LoadMore } from "@/components/interior/load-more";
import { initialsOf } from "@/components/small";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount } from "@/components/ui";
import {
  useFollowUpPeople,
  usePersonHandled,
  type FollowUpPerson,
  type PeopleLens,
  type PeopleView,
} from "@/lib/api/followUpPeople";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { counted } from "@/lib/ownWords";

import { chipOf, nameOf, whyLine, type Chip } from "./peopleCopy";
import { situationName } from "./situationCopy";
import { StopPersonDialog } from "./stopPerson";

const VIEWS: readonly { view: PeopleView; label: string }[] = [
  { view: "next", label: "Next" },
  { view: "needs_you", label: "Needs you" },
  { view: "waiting", label: "Waiting for them" },
  { view: "finished", label: "Finished" },
];

/** Who stands on top of Next before the button to all who need the owner. */
const NEEDS_SHOWN = 3;
/** Who is next, before the button to all of them. */
const NEXT_SHOWN = 5;

const CHIP: Record<Chip["kind"], { icon: typeof Phone; className: string; place: "sea" | "green" | "festival" | "evening" }> = {
  call: { icon: Phone, place: "sea", className: "bg-(--place-tint) text-(--place)" },
  whatsapp: { icon: MessageCircle, place: "green", className: "bg-(--place-tint) text-(--place)" },
  you: { icon: Bell, place: "festival", className: "bg-(--place-tint) text-(--place)" },
  quiet: { icon: CirclePause, place: "evening", className: "bg-chip-neutral text-ink-muted" },
};

/** The next thing for somebody, with its sign. */
export function NextPill({ chip }: { chip: Chip }) {
  const { icon: Icon, className, place } = CHIP[chip.kind];
  return (
    <span data-place={place} className={`inline-flex max-w-full items-center gap-1.5 rounded-[1rem] px-3 py-1 text-meta font-semibold ${className}`}>
      {chip.kind === "quiet" ? null : <Icon aria-hidden className="size-3.5 shrink-0" />}
      <span className="min-w-0 [overflow-wrap:anywhere]">{chip.words}</span>
    </span>
  );
}

/** Who is next, and behind the choices who needs the owner, who is waited for and whose is over. */
export function PeoplePart({
  lens,
  onLens,
  canChange,
  now,
}: {
  lens: PeopleLens;
  onLens: (lens: PeopleLens) => void;
  canChange: boolean;
  now: number;
}) {
  const own = useOwnWords();
  const { session } = useClientRealm();
  const plain = lens.view === "next" && !lens.when && !lens.situation;
  const needs = useFollowUpPeople(session, { view: "needs_you" }, plain);
  const waiting = needs.data?.pages[0];
  return (
    <section aria-labelledby="who-is-next">
      <div className="mb-3 mt-7 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 sm:mt-8">
        <h2 id="who-is-next" tabIndex={-1} className="scroll-mt-24 text-heading text-ink outline-none">
          Who is next
        </h2>
        <fieldset data-place="evening" className="flex min-w-0 flex-wrap gap-2">
          <legend className="sr-only">Whom to show</legend>
          {VIEWS.map(({ view, label }) => (
            <PressPill key={view} type="radio" name="follow-up-people" pressed={lens.view === view && !lens.situation} onPress={() => onLens({ view })}>
              {label}
            </PressPill>
          ))}
        </fieldset>
      </div>
      <Narrowed lens={lens} onClear={() => onLens({ view: lens.situation ? "next" : lens.view })} />
      {lens.situation ? (
        <InSituation lens={lens} canChange={canChange} now={now} />
      ) : (
        <div className="space-y-3">
          {plain && waiting && waiting.items.length > 0 ? (
            <div>
              <Rows
                label="Needs you"
                people={waiting.items.slice(0, NEEDS_SHOWN)}
                canChange={canChange}
                now={now}
                head={
                  <span className="flex items-center gap-2 text-meta font-semibold text-ink-muted">
                    <Bell aria-hidden className="size-3.5" />
                    Needs you
                  </span>
                }
              />
              {waiting.counts.needs_you > NEEDS_SHOWN ? (
                <SeeAll onClick={() => onLens({ view: "needs_you" })}>{`See all ${formatCount(waiting.counts.needs_you)} who need you`}</SeeAll>
              ) : null}
            </div>
          ) : null}
          {plain && needs.error && !needs.data ? (
            <ProblemNotice what="Who needs you did not load." error={needs.error} onRetry={() => void needs.refetch()} />
          ) : null}
          <List lens={lens} first={plain ? NEXT_SHOWN : undefined} canChange={canChange} now={now} empty={emptyWords(lens, own.people)} />
        </div>
      )}
    </section>
  );
}

function SeeAll({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`${TEXT_ACTION} mt-2`} onClick={onClick}>
      {children}
      <ChevronRight aria-hidden className="size-4 shrink-0" />
    </button>
  );
}

function emptyWords(lens: PeopleLens, people: string): string {
  if (lens.how) return `No ${people} in the last 30 days.`;
  switch (lens.view) {
    case "needs_you":
      return "Nobody needs you now.";
    case "waiting":
      return "Nobody is waited for now.";
    case "finished":
      return "Nobody's Follow-up ended in the last 30 days.";
    default:
      return lens.when === "today" ? "Nothing more goes out today." : lens.when === "later" ? "Nothing is planned after today." : "Nobody is next now.";
  }
}

/** What the list is narrowed to, in words, with the way back to all of it. */
function Narrowed({ lens, onClear }: { lens: PeopleLens; onClear: () => void }) {
  const own = useOwnWords();
  const words = lens.situation
    ? `Only: ${situationName(lens.situation, own)}`
    : lens.when
      ? lens.when === "today" ? "Only today" : "Only after today"
      : lens.how === "booked"
        ? `Only those who booked ${own.aBooking}`
        : null;
  if (!words) return null;
  return (
    <button
      type="button"
      onClick={onClear}
      aria-label={`${words}. Show all`}
      className="press mb-3 inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-meta font-semibold text-ink hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
    >
      <span className="min-w-0 truncate">{words}</span>
      <X aria-hidden className="size-3.5 shrink-0 text-ink-muted" />
    </button>
  );
}

/** One situation's people: who is next in it, then who is waited for. Together they are its count. */
function InSituation({ lens, canChange, now }: { lens: PeopleLens; canChange: boolean; now: number }) {
  return (
    <div className="space-y-5">
      <List lens={{ view: "next", situation: lens.situation }} title="Next" canChange={canChange} now={now} empty="Nobody is next here now." />
      <List lens={{ view: "waiting", situation: lens.situation }} title="Waiting for them" canChange={canChange} now={now} empty="Nobody is waited for here now." />
    </div>
  );
}

/** One list, a page at a time; `first` of them until all are asked for. */
function List({
  lens,
  title,
  first,
  canChange,
  now,
  empty,
}: {
  lens: PeopleLens;
  title?: string;
  first?: number;
  canChange: boolean;
  now: number;
  empty: string;
}) {
  const own = useOwnWords();
  const { session } = useClientRealm();
  const [all, setAll] = useState(first === undefined);
  const list = useFollowUpPeople(session, lens);
  const page = list.data?.pages[0];
  if (!list.data || !page) {
    return list.error ? (
      <ProblemNotice what="These people did not load." error={list.error} onRetry={() => void list.refetch()} />
    ) : (
      <Skeleton rows={4} label="Loading who is next" />
    );
  }
  // Somebody can move between two pages while they are read.
  const people = [...new Map(list.data.pages.flatMap((each) => each.items).map((person) => [person.phone_e164, person])).values()];
  const shown = all || first === undefined ? people : people.slice(0, first);
  const label = title ?? VIEWS.find(({ view }) => view === lens.view)!.label;
  return (
    <div>
      {title || lens.when || lens.view !== "next" ? (
        <p role="status" className="mb-2 text-meta text-ink-muted">
          {title ? <b className="font-semibold text-ink">{`${title}: `}</b> : null}
          {counted(formatCount(page.total), page.total, own.person, own.people)}
        </p>
      ) : null}
      {people.length === 0 ? (
        <p className="rounded-[1.125rem] border border-line bg-surface p-4 text-body text-ink-muted sm:p-4.5">{empty}</p>
      ) : (
        <Rows label={label} people={shown} canChange={canChange} now={now} />
      )}
      {!all && page.total > shown.length ? <SeeAll onClick={() => setAll(true)}>{`See all ${formatCount(page.total)}`}</SeeAll> : null}
      {all && list.hasNextPage ? (
        <LoadMore
          auto={false}
          hasMore={list.hasNextPage}
          labels={{ idle: `Show more of ${formatCount(page.total)}` }}
          onLoad={async () => {
            const result = await list.fetchNextPage();
            if (result.isError) throw result.error;
            return result.hasNextPage;
          }}
        />
      ) : null}
    </div>
  );
}

function Rows({ label, people, canChange, now, head }: { label: string; people: readonly FollowUpPerson[]; canChange: boolean; now: number; head?: ReactNode }) {
  const [stopping, setStopping] = useState<FollowUpPerson | null>(null);
  return (
    <div className="rounded-[1.125rem] border border-line bg-surface px-4 py-1 sm:px-4.5">
      {head ? <div className="pb-0.5 pt-3">{head}</div> : null}
      <ul aria-label={label} className="divide-y divide-line">
        {people.map((person, index) => (
          <PersonLine key={person.phone_e164} person={person} index={index} canChange={canChange} now={now} onStop={() => setStopping(person)} />
        ))}
      </ul>
      {stopping?.lead_id ? <StopPersonDialog leadId={stopping.lead_id} name={nameOf(stopping)} onClose={() => setStopping(null)} /> : null}
    </div>
  );
}

function PersonLine({ person, index, canChange, now, onStop }: { person: FollowUpPerson; index: number; canChange: boolean; now: number; onStop: () => void }) {
  const own = useOwnWords();
  const { session, href } = useClientRealm();
  const slug = session.orgSlug;
  const handled = usePersonHandled(session);
  const handling = useActionFeedback(handled, { errorTitle: "Could not take them off", successToast: "Taken off Needs you" });
  const name = nameOf(person);
  const why = whyLine(person, own, now);
  const chip = chipOf(person, own, now);
  const { lead_id: leadId, needs } = person;
  const at = (path: string) => href(`/c/${slug}/${path}`);
  const items: MenuItem[] = [
    ...(leadId
      ? [
          { id: "plan", label: "See what comes next", href: at(`follow-ups/people/${leadId}`) },
          { id: "page", label: "Open their page", href: at(`leads/${leadId}`), icon: <UserRound className="size-4" /> },
        ]
      : []),
    ...(needs?.call_id ? [{ id: "call", label: "Open the call", href: at(`calls/${needs.call_id}`) }] : []),
    ...(needs?.kind !== "booking" && person.next?.appointment_id ? [{ id: "booking", label: `Open ${own.bookings}`, href: at("appointments") }] : []),
    ...(person.waits?.kind === "release" ? [{ id: "release", label: "Release them", href: at("lead-sources") }] : []),
    ...(canChange && leadId && (person.view === "next" || person.view === "waiting" || needs)
      ? [{ id: "stop", label: "Stop everything", tone: "danger" as const, separated: true, icon: <Hand className="size-4" />, onSelect: onStop }]
      : []),
  ];
  return (
    <li className="relative flex items-start gap-3 py-3 sm:items-center">
      <span aria-hidden data-place={turnOf(index)} className="grid size-9.5 shrink-0 place-items-center rounded-full bg-(--place-tint) text-meta font-semibold text-(--place)">
        {person.name ? initialsOf(person.name).slice(0, 1) : person.phone_e164.slice(-2)}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-1.5 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          {leadId ? (
            <Link
              href={at(`follow-ups/people/${leadId}`)}
              className="text-body font-semibold text-ink underline-offset-2 [overflow-wrap:anywhere] after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-brand"
            >
              {name}
            </Link>
          ) : (
            <span className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{name}</span>
          )}
          {why ? <p className="line-clamp-2 text-body text-ink-muted [overflow-wrap:anywhere]">{why}</p> : null}
        </div>
        {chip ? (
          <div className="min-w-0 sm:max-w-[45%] sm:shrink-0">
            <NextPill chip={chip} />
          </div>
        ) : null}
        {needs?.kind === "booking" ? (
          // Its need is over when the booking is settled, which only the bookings can do.
          <Link href={at("appointments")} className={`${SECONDARY_BUTTON_SM} relative z-raised max-sm:self-start`}>
            {`Open ${own.bookings}`}
          </Link>
        ) : needs && leadId && canChange ? (
          <ActionButton
            variant="secondary-sm"
            className="relative z-raised max-sm:self-start"
            status={handling.status}
            retryable={handling.retryable}
            pendingLabel="Saving…"
            successLabel="Done"
            aria-label={`Done with ${name}`}
            onClick={() => handling.run(leadId)}
          >
            <Check aria-hidden className="size-3.5" />
            Done
          </ActionButton>
        ) : null}
      </div>
      {items.length > 0 ? (
        <div className="relative z-raised -mr-2 shrink-0">
          <RowMenu label={name} items={items} />
        </div>
      ) : null}
    </li>
  );
}
