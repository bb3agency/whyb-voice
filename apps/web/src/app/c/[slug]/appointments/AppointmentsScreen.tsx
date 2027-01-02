"use client";

import { Bell, Plus, Upload } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { useActionFeedback } from "@/components/arc/feedback";
import { todayIST, type ISODate } from "@/components/arc/ist-dates";
import { EmptyState } from "@/components/console/emptyState";
import { EmptySketch } from "@/components/console/emptySketch";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { PRIMARY_BUTTON, ProblemNotice, RestrictionNote, SECONDARY_BUTTON, Skeleton, formatCount } from "@/components/ui";
import {
  useAppointmentDays,
  useAppointmentSettings,
  useAppointments,
  useMarkArrived,
  type Appointment,
} from "@/lib/api/appointments";
import { useWriteAccess } from "@/lib/api/hooks";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { usePageMark } from "@/lib/pageMark";
import { say } from "@/lib/words/say";

import { CampaignTop } from "../campaigns/CampaignTop";
import { TrialLockNotice } from "../TrialLockNotice";
import { AddDrawer, type AddTab } from "./AddDrawer";
import { CalendarPart, ViewSwitch } from "./calendar/CalendarPart";
import { useView } from "./calendar/useView";
import { dayInside, whoOf } from "./appointmentWords";
import { BookingsTurnedOff } from "./BookingsTurnedOff";
import { DayList } from "./DayList";
import { DayStrip, STRIP_DAYS } from "./DayStrip";
import { DaySummary } from "./DaySummary";
import { pageName } from "./messages/messageWords";
import { PersonDrawer } from "./PersonDrawer";

type Open = { what: "person"; item: Appointment; toMove?: boolean } | { what: "add"; tab: AddTab; day?: ISODate; time?: string };

/**
 * WHO IS COMING AND WHEN (D-1332): one day's people with what each answered, a round button for the
 * desk to press as they arrive. How a booking reaches them, by WhatsApp or a call, is a page of its own
 * behind the bell (`messages/`).
 */
export function AppointmentsScreen({ opens = null }: { opens?: ISODate | null }) {
  const { session, href } = useClientRealm();
  const words = useOwnWords();
  const settings = useAppointmentSettings(session);
  const today = todayIST();
  // Null follows the clock over midnight; a day that was picked stays.
  const [picked, setPicked] = useState<ISODate | null>(opens === today ? null : opens);
  const day = picked ?? today;
  const showDay = (next: ISODate) => setPicked(next === today ? null : next);
  const off = settings.data?.shown === false;
  const [view, setView] = useView(session.orgSlug, opens ? "list" : null);
  // A calendar reads its own days.
  const list = useAppointments(session, day, day === today, view === "list");
  const days = useAppointmentDays(session, today, STRIP_DAYS).data?.days;
  const write = useWriteAccess(session, "leads:dispatch", say("change these"));
  // Putting people down and ticking who came are staff's too (D-1371).
  const desk = useWriteAccess(session, "bookings:desk", say("change these"));
  const [open, setOpen] = useState<Open | null>(null);
  const [justMarked, setJustMarked] = useState<ReadonlySet<string>>(new Set());
  // A long word for a booking keeps its two buttons beside it on a phone (`places.css`).
  const tightTop = usePageMark("data-tight-top", "");

  const mark = useMarkArrived(session);
  const marking = useActionFeedback(mark, {
    errorTitle: say("That was not saved"),
    // The other way needs no message: the round button shows it.
    successToast: (saved, { arrived }) => (arrived ? say("{who} is here", { who: whoOf(saved) }) : null),
    undo: (saved) => mark.mutate({ id: saved.id, arrived: false }),
    undoLabel: say("Undo"),
  });
  const onArrived = (item: Appointment, arrived: boolean) => {
    setJustMarked((all) => new Set(all).add(item.id));
    marking.run({ id: item.id, arrived });
  };

  const messages = pageName(words.Booking);
  const data = list.data;
  const held = data ? data.counts.total + data.counts.cancelled : 0;
  useCopilotSurface({
    route: "/c/{slug}/appointments",
    title: words.bookings,
    realm: "client",
    fields: [],
    facts: [
      { key: "view", label: "How it is looked at", value: view },
      { key: "day", label: "The day on screen", value: day === today ? `${day} (today)` : day },
      ...(data
        ? Object.entries(data.counts).map(([key, n]) => ({ key, label: `How many: ${key.replaceAll("_", " ")}`, value: String(n) }))
        : view === "list"
          ? [{ key: "state", label: "What is on screen", value: list.error ? "the list did not load" : "still loading" }]
          : []),
    ],
    apply: noFill,
  });

  if (off) return <BookingsTurnedOff bookings={words.bookings} offered={settings.data?.offered.page !== false} />;

  // Read live, so an open drawer follows its row; one that moved to another day keeps what it had.
  const person = open?.what === "person" ? (data?.items.find((item) => item.id === open.item.id) ?? open.item) : null;
  const main = (
    <>
      <DayStrip today={today} day={day} counts={days} words={words} onPick={showDay} />
      {data ? (
        <>
          <ReadAgainFailed what={say("This day did not load again.")} read={list} />
          {data.items.length === 0 ? (
            <EmptyState
              illustration={<EmptySketch kind="callbacks" />}
              message={say("No {bookings} {day}", { bookings: words.bookings, day: dayInside(day, today) })}
              hint={desk.allowed ? say("Add one, or give a whole list at once.") : undefined}
              action={
                desk.allowed ? (
                  <button type="button" className={PRIMARY_BUTTON} onClick={() => setOpen({ what: "add", tab: "one" })}>
                    {say("Add {a_booking}", { a_booking: words.aBooking })}
                  </button>
                ) : null
              }
            />
          ) : (
            <>
              <DaySummary list={data} today={today} words={words} />
              <DayList
                items={data.items}
                day={day}
                today={today}
                justMarked={justMarked}
                mayMark={desk.allowed}
                onOpen={(item) => setOpen({ what: "person", item })}
                onArrived={onArrived}
              />
              {data.items.length < held ? (
                // Those still to come are the ones the server sends first.
                <p className="px-0.5 text-body text-ink-muted">
                  {say("Showing {part} of {total}{lens}", { part: formatCount(data.items.length), total: formatCount(held), lens: "" })}
                </p>
              ) : null}
            </>
          )}
        </>
      ) : list.error ? (
        <Panel>
          <ProblemNotice what={say("This day did not load.")} error={list.error} onRetry={() => void list.refetch()} />
        </Panel>
      ) : (
        <Panel>
          <Skeleton rows={7} label={say("Loading {bookings}", { bookings: words.bookings })} />
        </Panel>
      )}
    </>
  );
  return (
    <PageStack>
      <CampaignTop list />
      <span ref={tightTop} hidden />
      <PageTop
        actions={
          <>
            <Link
              href={href(`/c/${session.orgSlug}/appointments/messages`)}
              aria-label={messages}
              title={messages}
              className={`${SECONDARY_BUTTON} touch:min-w-11`}
            >
              <Bell aria-hidden className="size-4.5 md:size-4" />
              <span className="max-md:hidden">{messages}</span>
            </Link>
            {desk.allowed ? (
              <>
                <button type="button" onClick={() => setOpen({ what: "add", tab: "list" })} className={`${SECONDARY_BUTTON} max-sm:hidden`}>
                  <Upload aria-hidden className="size-4" />
                  {say("Add a list")}
                </button>
                <button type="button" onClick={() => setOpen({ what: "add", tab: "one" })} className={PRIMARY_BUTTON}>
                  <Plus aria-hidden className="size-4" />
                  {/* On a phone of 344 to 384px the word would push both buttons under the name. */}
                  <span className="min-[21.5rem]:max-[24rem]:sr-only">{say("Add")}</span>
                </button>
              </>
            ) : null}
          </>
        }
      />
      <TrialLockNotice lock="bookings" />
      <RestrictionNote reason={desk.reason} />
      <ViewSwitch view={view} onView={setView} />
      {view === "list" ? (
        main
      ) : (
        <>
          {view === "day" ? (
            <div className="sm:hidden">
              <DayStrip today={today} day={day} counts={days} words={words} onPick={showDay} />
            </div>
          ) : null}
          <CalendarPart
            view={view}
            day={day}
            today={today}
            words={words}
            acts={{
              mayMark: desk.allowed,
              mayWrite: write.allowed,
              onArrived: (item) => onArrived(item, true),
              onChangeTime: (item) => setOpen({ what: "person", item, toMove: true }),
              onOpen: (item) => setOpen({ what: "person", item }),
            }}
            onView={setView}
            onDay={showDay}
            onAdd={desk.allowed ? (on, time) => setOpen({ what: "add", tab: "one", day: on, time }) : null}
          />
        </>
      )}
      {person ? (
        <PersonDrawer
          key={person.id}
          item={person}
          today={today}
          words={words}
          mayWrite={write.allowed}
          mayMark={desk.allowed}
          refusal={write.reason}
          toMove={open?.what === "person" && open.toMove}
          onArrived={onArrived}
          onMoved={showDay}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.what === "add" ? (
        <AddDrawer
          from={open.tab}
          day={open.day ?? day}
          time={open.time}
          today={today}
          words={words}
          onAdded={(added) => added && showDay(added)}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </PageStack>
  );
}
