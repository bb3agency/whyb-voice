"use client";

/**
 * HOW THE OWNER WANTS PIP TO WRITE THE SCRIPT (D-1004): a tone beside Generate, a note
 * behind "Add a note for Pip" (up to 1,000 characters), and a pointer to the files and notes
 * when none are picked, since Pip then has only what the campaign is for to work from and
 * leaves out what it cannot back.
 *
 * The tone and note go with this one request; nothing is saved on the campaign.
 */

import { useEffect, useRef } from "react";

import { FIELD, SECONDARY_BUTTON_SM } from "@/components/ui";
import { INSTRUCTION_MAX, type ScriptAsk } from "@/lib/api/campaignWorkspace";

import { RoomCounter } from "../agents/panels/openingLineFix";

export type Tone = NonNullable<ScriptAsk["tone"]>;

/** The tones the server takes (`campaign_script_ask.TONES`), in the owner's words. */
export const TONE_CHOICES: { value: Tone | ""; label: string }[] = [
  { value: "", label: "Pip decides" },
  { value: "warm", label: "Warm" },
  { value: "respectful", label: "Respectful" },
  { value: "brief", label: "Short and direct" },
];

export function TonePick({
  value,
  onChange,
  disabled,
  title,
}: {
  value: Tone | "";
  onChange: (tone: Tone | "") => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <label className="block shrink-0">
      <span className="sr-only">Tone</span>
      <select
        className={`${FIELD} mt-0! sm:w-auto! sm:min-w-31`}
        value={value}
        disabled={disabled}
        title={title}
        onChange={(e) => onChange(e.target.value as Tone | "")}
      >
        {TONE_CHOICES.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The note for Pip: what the owner wants this script to follow, in their own words. Opened from the
 *  script's menu, so it takes the keyboard. */
export function PipNote({
  value,
  onChange,
  onRemove,
  disabled,
}: {
  value: string;
  onChange: (note: string) => void;
  onRemove: () => void;
  disabled?: boolean;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="pip-script-note" className="text-meta font-emphasis text-ink">
          Note for Pip
        </label>
        <button type="button" className={SECONDARY_BUTTON_SM} onClick={onRemove}>
          Remove
        </button>
      </div>
      {/* A real note runs several sentences (who the agent is, what it says first, which
          words stay in English), so the box grows with it where the browser can. */}
      <textarea
        id="pip-script-note"
        ref={box}
        rows={3}
        maxLength={INSTRUCTION_MAX}
        aria-describedby="pip-script-note-room"
        placeholder="For example: keep every line short"
        className={`${FIELD} mt-1 [field-sizing:content] min-h-16 max-h-72`}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
      <RoomCounter id="pip-script-note-room" text={value} room={INSTRUCTION_MAX} />
    </div>
  );
}
