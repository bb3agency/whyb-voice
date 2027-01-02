"use client";

import { useId, useState } from "react";

import type { ISODate } from "@/components/arc/ist-dates";
import { FootedDrawer, useFormBusy } from "@/components/formFoot";
import type { ListSource } from "@/lib/api/appointments";
import type { OwnWords } from "@/lib/api/ownWords";
import { say } from "@/lib/words/say";

import { dayOf } from "./appointmentWords";
import { ListForm } from "./ListForm";
import { PersonForm, emptyTyped, type Typed } from "./PersonForm";

export type AddTab = "one" | "list";

/** Adding by hand: one person, or a whole list at once. */
export function AddDrawer({
  from,
  day,
  time = "",
  today,
  words,
  onAdded,
  onClose,
}: {
  from: AddTab;
  /** The day on screen, which one person is offered first. */
  day: ISODate;
  /** "HH:MM" where a time was pressed on the calendar. */
  time?: string;
  today: ISODate;
  words: OwnWords;
  /** They stand on this day; null where a list went over several. */
  onAdded: (day: ISODate | null) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<AddTab>(from);
  const [typed, setTyped] = useState<Typed>(() => {
    const empty = emptyTyped(day < today ? today : day);
    return { ...empty, when: { ...empty.when, time } };
  });
  const [source, setSource] = useState<ListSource | null>(null);
  return (
    <FootedDrawer open onClose={onClose} title={say("Add {bookings}", { bookings: words.bookings })} fit>
      <div className="space-y-4">
        <Tabs value={tab} onChange={setTab} />
        {tab === "one" ? (
          <PersonForm
            today={today}
            words={words}
            typed={typed}
            onTyped={setTyped}
            onDone={(saved) => {
              onAdded(dayOf(saved.starts_at));
              onClose();
            }}
          />
        ) : (
          <ListForm
            day={typed.when.day}
            today={today}
            words={words}
            source={source}
            onSource={setSource}
            onDone={(days) => {
              onAdded(days.length === 1 ? days[0]! : null);
              onClose();
            }}
          />
        )}
      </div>
    </FootedDrawer>
  );
}

function Tabs({ value, onChange }: { value: AddTab; onChange: (tab: AddTab) => void }) {
  const name = useId();
  const busy = useFormBusy();
  const tabs: { tab: AddTab; label: string }[] = [
    { tab: "one", label: say("One person") },
    { tab: "list", label: say("A list") },
  ];
  return (
    <div role="radiogroup" aria-label={say("One person or a list")} className="grid grid-cols-2 gap-1 rounded-[0.8125rem] bg-app p-1">
      {tabs.map(({ tab, label }) => (
        <label
          key={tab}
          className={`press flex min-h-9 cursor-pointer items-center justify-center rounded-[0.625rem] px-2 text-body font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong touch:min-h-11 ${
            tab === value ? "bg-surface text-brand-strong shadow-card" : "text-ink-muted"
          }`}
        >
          <input type="radio" name={name} value={tab} checked={tab === value} disabled={busy} onChange={() => onChange(tab)} className="sr-only" />
          {label}
        </label>
      ))}
    </div>
  );
}
