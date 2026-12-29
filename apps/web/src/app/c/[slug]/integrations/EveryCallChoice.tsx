"use client";

import { useId } from "react";

import { ChoiceCards } from "@/components/console/choiceCards";

/** Whose results a destination takes (D-1178): the whole business's, or a chosen few's. */
export function EveryCallChoice({
  value,
  onChange,
  disabled = false,
}: {
  value: boolean;
  onChange: (everyCall: boolean) => void;
  disabled?: boolean;
}) {
  const name = useId();
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <ChoiceCards
        legend="Send it"
        name={name}
        value={value ? "every" : "chosen"}
        onChange={(next) => onChange(next === "every")}
        columns="sm:grid-cols-2"
        options={[
          { value: "every", label: "Every call and person", hint: "Any campaign or line can still stop its own." },
          { value: "chosen", label: "Only what I choose", hint: "Switch it on from a campaign's or line's page." },
        ]}
      />
    </fieldset>
  );
}
