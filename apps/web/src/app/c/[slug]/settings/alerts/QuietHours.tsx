"use client";

import { Moon, Pencil } from "lucide-react";
import { useId, useRef } from "react";

import { RowEditor, useRowChange, useRowEditor } from "@/components/callHandlingRows";
import { CardName, LightTile, TileFigure } from "@/components/console/lightCards";
import { FIELD, FIELD_LABEL, ProblemNotice, SECONDARY_BUTTON, Skeleton, ToggleSwitch } from "@/components/ui";
import type { AlertPreferences } from "@/lib/api/alertPreferences";
import { hourWords } from "@/lib/clock";

import type { AlertSettings } from "./useAlertSettings";

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/** Whether an hour is a quiet one, as the server reads the two ends (`Preferences.quiet_at`). */
export const isQuiet = (hour: number, from: number, until: number) =>
  from < until ? hour >= from && hour < until : hour >= from || hour < until;

/** The day from noon to noon, so a night is one stretch of it. The words over it say the same. */
function NightLine({ quiet }: { quiet: { from: number; until: number } | null }) {
  return (
    <div aria-hidden data-place="evening" className="mt-4">
      <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-full">
        {HOURS.map((at) => {
          const on = quiet !== null && isQuiet((at + 12) % 24, quiet.from, quiet.until);
          return <span key={at} data-quiet={on || undefined} className={`flex-1 rounded-[2px] ${on ? "bg-(--place)" : "bg-ink/[0.08]"}`} />;
        })}
      </div>
      <div className="mt-1.5 flex justify-between text-meta text-ink-muted">
        <span>Noon</span>
        <span>Midnight</span>
        <span>Noon</span>
      </div>
    </div>
  );
}

export function QuietHours({ settings }: { settings: AlertSettings }) {
  const { read } = settings;
  return (
    <LightTile>
      <CardName icon={Moon} place="evening" heading="h2">
        Quiet hours
      </CardName>
      {read.data ? (
        <Hours prefs={read.data} settings={settings} />
      ) : (
        <div className="mt-4">
          {read.error != null ? (
            <ProblemNotice error={read.error} what="Your quiet hours did not load." onRetry={() => void read.refetch()} />
          ) : (
            <Skeleton rows={4} label="Loading your quiet hours" />
          )}
        </div>
      )}
    </LightTile>
  );
}

function Hours({ prefs, settings }: { prefs: AlertPreferences; settings: AlertSettings }) {
  const held = () => ({ on: prefs.quiet_enabled, from: prefs.quiet_start_hour, until: prefs.quiet_end_hour });
  const editor = useRowEditor(held, settings.errorOf("quiet"));
  const { editing, form, setForm, close, open } = editor;
  const changed =
    editing && (form.on !== prefs.quiet_enabled || form.from !== prefs.quiet_start_hour || form.until !== prefs.quiet_end_hour);
  useRowChange(editor, changed);
  const change = useRef<HTMLButtonElement>(null);
  const shut = () => {
    close();
    // The form took the keyboard's place with it.
    window.requestAnimationFrame(() => {
      if (document.activeElement === document.body) change.current?.focus({ preventScroll: true });
    });
  };
  if (editing) {
    return (
      <div className="mt-4">
        <RowEditor
          label="Save"
          changed={changed}
          status={settings.statusOf("quiet")}
          waitingFor={settings.waitingFor("quiet")}
          refusal={editor.refusal}
          onCancel={shut}
          onSave={() => settings.run("quiet", { quiet_enabled: form.on, quiet_start_hour: form.from, quiet_end_hour: form.until }, shut)}
        >
          <ToggleSwitch
            label="Quiet hours"
            hint="Email, WhatsApp and phone alerts wait, then come as one."
            // Turning them on is why "Set quiet hours" was pressed; nothing is saved until Save.
            checked={form.on}
            onChange={(on) => setForm((was) => ({ ...was, on }))}
          />
          {form.on ? (
            <div className="flex flex-wrap gap-4">
              <HourSelect label="From" value={form.from} onChange={(from) => setForm((was) => ({ ...was, from }))} />
              <HourSelect label="Until" value={form.until} onChange={(until) => setForm((was) => ({ ...was, until }))} />
            </div>
          ) : null}
        </RowEditor>
        {changed ? null : (
          <button type="button" className={`${SECONDARY_BUTTON} max-sm:w-full`} onClick={shut}>
            Close
          </button>
        )}
      </div>
    );
  }
  const quiet = prefs.quiet_enabled ? { from: prefs.quiet_start_hour, until: prefs.quiet_end_hour } : null;
  return (
    <>
      <TileFigure under={quiet ? "Email, WhatsApp and phone wait, then come as one" : "Alerts come at any hour"}>
        {quiet ? `${hourWords(quiet.from)} to ${hourWords(quiet.until)}` : "Off"}
      </TileFigure>
      <NightLine quiet={quiet} />
      {quiet ? <p className="mt-2 text-meta text-ink-muted">What is always on does not wait.</p> : null}
      {prefs.account_editable ? (
        <div className="mt-auto pt-4">
          <button
            ref={change}
            type="button"
            className={`${SECONDARY_BUTTON} max-sm:w-full`}
            aria-label={quiet ? "Change quiet hours" : undefined}
            onClick={() => {
              open();
              if (!quiet) setForm((was) => ({ ...was, on: true }));
            }}
          >
            {quiet ? <Pencil aria-hidden className="size-4" /> : null}
            {quiet ? "Change" : "Set quiet hours"}
          </button>
        </div>
      ) : null}
    </>
  );
}

function HourSelect({ label, value, onChange }: { label: string; value: number; onChange: (hour: number) => void }) {
  const id = useId();
  return (
    <div className="w-28">
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      <select id={id} className={FIELD} value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {HOURS.map((hour) => (
          <option key={hour} value={hour}>
            {hourWords(hour)}
          </option>
        ))}
      </select>
    </div>
  );
}
