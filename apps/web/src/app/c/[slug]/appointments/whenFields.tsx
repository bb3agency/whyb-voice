"use client";

import { Clock } from "lucide-react";
import { useState } from "react";

import { DatePicker } from "@/components/arc/calendar";
import { Field, FIELD_FLUSH } from "@/components/arc/field";
import type { ISODate } from "@/components/arc/ist-dates";
import { clockAsInstant } from "@/lib/clock";
import { istInputToInstant } from "@/lib/istTime";
import { plainDigits } from "@/lib/phoneNumber";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { say } from "@/lib/words/say";

import { dayFirst } from "./appointmentWords";

/** A day and a time as they are picked; `time` is "HH:MM", empty until one is given. */
export interface When {
  day: ISODate;
  time: string;
}

/** The instant the pair names, or null while there is no time. */
export const instantOf = ({ day, time }: When): string | null => (time ? istInputToInstant(`${day}T${time}`) : null);

/**
 * A time as people type it: "4:30 pm", "430pm", "4.30", "16:30". Without am or pm an hour is read as
 * the one shops are open at, eight in the morning to seven in the evening; the box then shows it
 * back in full. Null for anything else.
 */
export function readTime(typed: string): string | null {
  const found = /^(\d{1,2})(?:\s*[:.]\s*(\d{2})|(\d{2}))?\s*(?:([ap])\.?\s*m?\.?)?$/i.exec(plainDigits(typed).trim());
  if (!found) return null;
  const minute = Number(found[2] ?? found[3] ?? "0");
  let hour = Number(found[1]);
  const half = found[4]?.toLowerCase();
  if (minute > 59 || hour > 23 || (half && (hour > 12 || hour === 0))) return null;
  if (half) hour = (hour % 12) + (half === "p" ? 12 : 0);
  else if (hour > 0 && hour < 8) hour += 12;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function WhenFields({
  value,
  today,
  timeError,
  onChange,
}: {
  value: When;
  today: ISODate;
  timeError: string | null;
  onChange: (value: When) => void;
}) {
  return (
    <div className="grid grid-cols-2 items-start gap-2.5">
      <DatePicker
        label={say("Day")}
        value={value.day}
        min={today}
        face={(day) => dayFirst(day, today)}
        onChange={(day) => day && onChange({ ...value, day })}
      />
      <TimeField value={value.time} error={timeError} onChange={(time) => onChange({ ...value, time })} />
    </div>
  );
}

/**
 * A time of day, always shown as "4:30 pm". Under a finger the phone's own wheel opens; with a
 * keyboard it is typed. The browser's own time box alone would show 16:30 to whoever's device is set
 * to 24 hours.
 */
function TimeField({ value, error, onChange }: { value: string; error: string | null; onChange: (time: string) => void }) {
  const finger = useMediaQuery("(pointer: coarse)");
  const [typing, setTyping] = useState<string | null>(null);
  const shown = value ? clockAsInstant(value) : "";
  const unread = typing !== null && typing.trim() !== "" && readTime(typing) === null;
  return (
    <Field label={say("Time")} error={error ?? (unread ? say("Write it like 4:30 pm.") : null)}>
      {(control) => (
        <div className="relative mt-1">
          {finger ? (
            <>
              <span
                aria-hidden
                className={`${FIELD_FLUSH} flex! items-center pr-9 has-[+input:focus-visible]:border-brand has-[+input:focus-visible]:ring-2 has-[+input:focus-visible]:ring-brand/25 ${
                  error ? "border-danger" : ""
                } ${shown ? "" : "text-ink-muted"}`}
              >
                {shown || say("Choose")}
              </span>
              <input
                {...control}
                type="time"
                required
                value={value}
                onChange={(event) => onChange(event.target.value)}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </>
          ) : (
            <input
              {...control}
              type="text"
              required
              autoComplete="off"
              placeholder={clockAsInstant("16:30")}
              value={typing ?? shown}
              onChange={(event) => {
                setTyping(event.target.value);
                onChange(readTime(event.target.value) ?? "");
              }}
              // What was typed is put in full once it is left; what could not be read stays to be put right.
              onBlur={() => setTyping((now) => (now !== null && (now.trim() === "" || readTime(now) !== null) ? null : now))}
              className={`${FIELD_FLUSH} pr-9`}
            />
          )}
          <Clock aria-hidden className="pointer-events-none absolute inset-y-0 right-3 my-auto size-4 text-ink-faint" />
        </div>
      )}
    </Field>
  );
}
