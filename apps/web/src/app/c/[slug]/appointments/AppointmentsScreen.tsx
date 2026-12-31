"use client";

import { Plus, Settings, Upload } from "lucide-react";
import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { todayIST, type ISODate } from "@/components/arc/ist-dates";
import { EmptyState } from "@/components/console/emptyState";
import { EmptySketch } from "@/components/console/emptySketch";
import { PageTop } from "@/components/console/pageTop";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { FootedDrawer } from "@/components/formFoot";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { PRIMARY_BUTTON, ProblemNotice, RestrictionNote, SECONDARY_BUTTON, Skeleton, formatCount } from "@/components/ui";
import {
  useAppointmentDays,
  useAppointmentSettings,
  useAppointments,
  useMarkArrived,
  useSaveAppointmentSettings,
  type Appointment,
} from "@/lib/api/appointments";
import { useWriteAccess } from "@/lib/api/hooks";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { usePageMark } from "@/lib/pageMark";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { say } from "@/lib/words/say";

import { CampaignTop } from "../campaigns/CampaignTop";
import { TrialLockNotice } from "../TrialLockNotice";
import { AddDrawer, type AddTab } from "./AddDrawer";
import { dayInside, whoOf } from "./appointmentWords";
import { CallSettings } from "./CallSettings";
import { DayList } from "./DayList";
import { DayStrip, STRIP_DAYS } from "./DayStrip";
import { DaySummary } from "./DaySummary";
import { PersonDrawer } from "./PersonDrawer";

/** Room for the settings beside the list, the menu open. */
const WIDE = "(min-width: 80rem)";

type Open = { what: "person"; item: Appointment } | { what: "add"; tab: AddTab } | { what: "calls" };

/**
 * WHO IS COMING AND WHEN (D-1332): one day's people with what each answered, a round button for the
 * desk to press as they arrive, and the two calls their bookings place. The calls stand beside the
 * list on a wide screen and behind a button on any other.
 */
export function AppointmentsScreen({ opens = null }: { opens?: ISODate | null }) {
  const { session } = useClientRealm();
  const words = useOwnWords();
  const settings = useAppointmentSettings(session);
  const today = todayIST();
  // Null follows the clock over midnight; a day that was picked stays.
  const [picked, setPicked] = useState<ISODate | null>(opens === today ? null : opens);
  const day = picked ?? today;
  const showDay = (next: ISODate) => setPicked(next === today ? null : next);
  const off = settings.data?.shown === false;
  const list = useAppointments(session, day, day === today);
  const days = useAppointmentDays(session, today, STRIP_DAYS).data?.days;
  const write = useWriteAccess(session, "leads:dispatch", say("change these"));
  // Putting people down and ticking who came are staff's too (D-1371).
  const desk = useWriteAccess(session, "bookings:desk", say("change these"));
  const [open, setOpen] = useState<Open | null>(null);
  const [justMarked, setJustMarked] = useState<ReadonlySet<string>>(new Set());
  const wide = useMediaQuery(WIDE);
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

  const data = list.data;
  const held = data ? data.counts.total + data.counts.cancelled : 0;
  useCopilotSurface({
    route: "/c/{slug}/appointments",
    title: words.bookings,
    realm: "client",
    fields: [],
    facts: [
      { key: "day", label: "The day on screen", value: day === today ? `${day} (today)` : day },
      ...(data
        ? Object.entries(data.counts).map(([key, n]) => ({ key, label: `How many: ${key.replaceAll("_", " ")}`, value: String(n) }))
        : [{ key: "state", label: "What is on screen", value: list.error ? "the list did not load" : "still loading" }]),
    ],
    apply: noFill,
  });

  if (off) return <TurnedOff bookings={words.bookings} />;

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
            {wide ? null : (
              <button type="button" onClick={() => setOpen({ what: "calls" })} aria-label={say("The calls")} title={say("The calls")} className={`${SECONDARY_BUTTON} touch:min-w-11`}>
                <Settings aria-hidden className="size-4.5" />
              </button>
            )}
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
      {wide ? (
        <PageColumns
          side={
            <Panel>
              <h2 className="mb-3 text-heading text-ink">{say("The calls")}</h2>
              <CallSettings words={words} />
            </Panel>
          }
        >
          {main}
        </PageColumns>
      ) : (
        main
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
          onArrived={onArrived}
          onMoved={showDay}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.what === "add" ? (
        <AddDrawer
          from={open.tab}
          day={day}
          today={today}
          words={words}
          onAdded={(added) => added && showDay(added)}
          onClose={() => setOpen(null)}
        />
      ) : null}
      <FootedDrawer open={open?.what === "calls" && !wide} onClose={() => setOpen(null)} title={say("Calls")} initialFocus="container" fit>
        <CallSettings words={words} onLeave={() => setOpen(null)} />
      </FootedDrawer>
    </PageStack>
  );
}

/** The page of a business that takes none, opened by its address. */
function TurnedOff({ bookings }: { bookings: string }) {
  const { session } = useClientRealm();
  const write = useWriteAccess(session, "org:manage", say("turn this page on"));
  const save = useSaveAppointmentSettings(session);
  const saving = useActionFeedback(save, { errorTitle: say("That was not saved") });
  return (
    <PageStack>
      <EmptyState
        variant={write.allowed || write.reason === null ? "first-use" : "restricted"}
        illustration={<EmptySketch kind="callbacks" />}
        message={say("This page is off")}
        hint={write.reason ?? say("Turn it on to keep your {bookings} here and have people reminded by a call.", { bookings })}
        action={
          write.allowed ? (
            <ActionButton status={saving.status} retryable={saving.retryable} pendingLabel={say("Turning it on…")} onClick={() => saving.run({ shown: true })}>
              {say("Turn it on")}
            </ActionButton>
          ) : null
        }
      />
    </PageStack>
  );
}
