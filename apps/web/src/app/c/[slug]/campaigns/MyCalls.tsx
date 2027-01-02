"use client";

import { useState } from "react";
import { CalendarClock, ChevronRight, PhoneCall, Play, Pause } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Drawer } from "@/components/console/drawer";
import { CopyButton } from "@/components/interior/copy-button";
import { ProblemNotice, SECONDARY_BUTTON, Skeleton, formatCount, formatIST, formatPhone } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { useMyCalls, useUndoMark, useWriteResult, type MyPerson, type OwnResult, type SortedPeople } from "@/lib/api/sortedPeople";
import { formatDayShort } from "@/lib/istTime";
import { lightGround } from "@/lib/light/palettes";
import { useMediaQuery } from "@/lib/useMediaQuery";

import { AgainOn, ResultTiles, SECTION, calledName, firstName, useHearing } from "./personParts";

/** Why this person stands where they do in the list. */
function placeWords(person: MyPerson): string {
  switch (person.place) {
    case "asked":
      return person.call_at ? `Asked for ${formatIST(person.call_at).split(", ").at(-1)} today` : "Asked for today";
    case "overdue":
      return person.call_on ? `Asked for ${formatDayShort(person.call_on)}` : "Overdue";
    case "later":
      return person.call_on ? `On ${formatDayShort(person.call_on)}` : "Later";
    case "interested":
      return "Interested";
    case "question":
      return "Asked a question";
    case "rest":
      return "Undecided";
    case "not_reached":
      return "Not reached yet";
  }
}

/**
 * The reader's own calls, one person at a time: who and why now, what was said, the call from their own
 * phone, what came of it, and the next. A result is one press and can be taken back. The list is the
 * server's, so it is found again where it was left.
 */
export function MyCalls({ campaignId, sorted, onClose }: { campaignId: string; sorted: SortedPeople; onClose: () => void }) {
  const { session } = useClientRealm();
  const phone = useMediaQuery("(pointer: coarse)");
  const mine = useMyCalls(session, campaignId, true);
  const [passed, setPassed] = useState<readonly string[]>([]);
  const [rang, setRang] = useState<string | null>(null);
  const [again, setAgain] = useState<OwnResult | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const undo = useUndoMark(session, campaignId);
  const undoing = useActionFeedback(undo, { errorTitle: "Could not take it back" });
  const write = useWriteResult(session, campaignId);
  const people = mine.data?.people ?? [];
  // Those passed over come round again after the rest.
  const person = people.find((each) => !passed.includes(each.id)) ?? people[0];
  const passOver = (id: string) =>
    // Everybody passed once: start over from the top.
    setPassed((was) => (was.length + 1 >= people.length ? [] : [...was, id]));
  const next = () => {
    setRang(null);
    setAgain(null);
    setDay(null);
  };
  const writing = useActionFeedback(write, {
    errorTitle: "Could not save how it went",
    successToast: (data, vars) => {
      const who = people.find((each) => each.id === vars.person);
      const label = sorted.results.find((each) => each.key === vars.key)?.label ?? "Saved";
      return `${who ? calledName(who) : "Saved"}: ${label}${data.call_on ? `, call on ${formatDayShort(data.call_on)}` : ""}`;
    },
    undo: (data) => undoing.run(data.mark_id),
  });
  const hearing = useHearing(person?.call_id ?? null);
  const save = (result: OwnResult, callOn: string | null) => {
    if (!person) return;
    write.reset();
    writing.run({ person: person.id, key: result.key, call_on: callOn });
    // Still on the list, so the one after them comes first now.
    if (result.does === "again" || result.does === "no_reply") passOver(person.id);
    next();
  };
  const done = mine.data?.done ?? 0;
  const all = done + (mine.data?.waiting ?? 0);
  return (
    <Drawer
      open
      onClose={onClose}
      dirty={false}
      initialFocus="container"
      title="My calls"
      description={mine.data ? `${formatCount(done)} of ${formatCount(all)} done. Stop whenever you like, it keeps your place.` : undefined}
      footer={
        !person ? null : again ? (
          <div className="flex grow items-center justify-between gap-3">
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setAgain(null)}>
              Back
            </button>
            <ActionButton type="button" variant="primary" status={writing.status} disabled={!day} onClick={() => save(again, day)}>
              Save, next person
            </ActionButton>
          </div>
        ) : people.length > 1 ? (
          <div className="flex grow justify-end">
            <button
              type="button"
              className={SECONDARY_BUTTON}
              onClick={() => {
                passOver(person.id);
                next();
              }}
            >
              Next person <ChevronRight aria-hidden className="h-4 w-4" />
            </button>
          </div>
        ) : null
      }
    >
      {mine.error && !mine.data ? <ProblemNotice what="Your calls did not load." error={mine.error} onRetry={() => void mine.refetch()} /> : null}
      {mine.isPending ? <Skeleton rows={6} label="Loading your calls" /> : null}
      {mine.data && !person ? <p className="text-body text-ink">Nobody is left to call. Well done.</p> : null}
      {person ? (
        <div className="space-y-6">
          <div role="progressbar" aria-label="Your calls done" aria-valuemin={0} aria-valuemax={all} aria-valuenow={done} className="h-1.5 overflow-hidden rounded-full bg-ink/[0.07]">
            <div className="h-full origin-left rounded-full bg-brand transition-transform duration-(--duration-slow) ease-(--ease-out-strong) motion-reduce:transition-none" style={{ transform: `scaleX(${all ? done / all : 0})` }} />
          </div>
          <div style={lightGround("green")} className="rounded-[1.375rem] p-2.5">
            <div className="space-y-4 rounded-[0.9375rem] bg-surface p-4">
              <div>
                <p data-place={person.place === "asked" || person.place === "overdue" ? "festival" : "green"} className="mb-2 inline-flex items-center gap-1.5 rounded-lg bg-(--place-tint) px-2 py-1 text-meta font-semibold text-(--place)">
                  <CalendarClock aria-hidden className="size-3.5" /> {placeWords(person)}
                </p>
                <p className="text-heading text-ink">{calledName(person)}</p>
                <p className="flex items-center gap-1 text-body tabular-nums text-ink-muted">
                  {formatPhone(person.phone_e164)}
                  {phone ? null : <CopyButton value={person.phone_e164} label={`Copy ${firstName(person)}'s number`} />}
                </p>
                {person.called_at ? <p className="mt-1 text-meta text-ink-muted">{`${sorted.agent.name} spoke to them on ${formatIST(person.called_at)}`}</p> : null}
              </div>
              {person.question ? (
                <p data-place="festival" className="rounded-xl bg-(--place-tint) px-3.5 py-2.5 text-body text-ink">
                  <b className="font-semibold">Answer first:</b> {person.question}
                </p>
              ) : null}
              {person.points.length ? (
                <ul className="space-y-1.5">
                  {person.points.map((point) => (
                    <li key={point} className="flex gap-2.5 text-body text-ink">
                      <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand" />
                      <span className="[text-wrap:pretty]">{point}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className={`grid gap-2 ${phone && hearing.may ? "grid-cols-[1fr_auto]" : ""}`}>
                {phone ? (
                  <a href={`tel:${person.phone_e164}`} onClick={() => setRang(person.id)} className="press flex min-h-13 items-center justify-center gap-2 rounded-xl bg-brand-strong px-4 text-body font-semibold text-white">
                    <PhoneCall aria-hidden className="size-4.5" /> Call {firstName(person)}
                  </a>
                ) : null}
                {hearing.may ? (
                  <button type="button" onClick={() => hearing.hear(0)} className="press flex min-h-13 items-center justify-center gap-2 rounded-xl bg-brand-soft px-4 text-body font-semibold text-brand-strong">
                    {hearing.playing === null ? <Play aria-hidden className="size-4.5" /> : <Pause aria-hidden className="size-4.5" />}
                    {hearing.playing === null ? "Hear the last call" : "Stop"}
                  </button>
                ) : null}
              </div>
              {hearing.player}
            </div>
          </div>
          {again ? (
            <AgainOn after={again.label} named={person.call_on} on={day} onDay={setDay} />
          ) : rang === person.id || !phone ? (
            <section className="space-y-2.5">
              <h3 className={SECTION}>How did it go with {firstName(person)}?</h3>
              <ResultTiles
                results={sorted.results}
                chosen={null}
                disabled={write.isPending}
                onChoose={(result) => (result.does === "again" ? setAgain(result) : save(result, null))}
              />
            </section>
          ) : null}
        </div>
      ) : null}
    </Drawer>
  );
}
