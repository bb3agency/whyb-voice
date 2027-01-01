"use client";

import { useId } from "react";

import { PressPill } from "@/components/console/pressPill";

/** One choice of a few, saved as it is pressed. It keeps the keyboard's place while it saves, so a press
 *  in that moment is passed over rather than the pills being switched off. */
export function ChoicePills({
  label,
  options,
  value,
  disabled,
  saving,
  onChoose,
}: {
  label: string;
  options: readonly { value: string; label: string }[];
  /** What is chosen: while it saves, the one asked for. */
  value: string;
  disabled: boolean;
  saving: boolean;
  onChoose: (value: string) => void;
}) {
  const name = useId();
  return (
    <fieldset aria-busy={saving || undefined} className="mt-3.5 flex min-w-0 flex-wrap gap-2">
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <PressPill
          key={option.value}
          type="radio"
          name={name}
          pressed={option.value === value}
          disabled={disabled}
          onPress={() => {
            if (!saving) onChoose(option.value);
          }}
        >
          {option.label}
        </PressPill>
      ))}
    </fieldset>
  );
}
