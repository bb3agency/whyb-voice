import type { ReactNode } from "react";
import { Check } from "lucide-react";

/**
 * One answer to press, on a card of its place's tint (`TintCard`) or anywhere under a `data-place`.
 * Pressed, it is filled with the place's colour and ticked, so colour is never the only sign. A
 * checkbox where several can be on, a radio where one is: the keyboard and a screen reader get the
 * browser's own. Stand them in a `fieldset` with a legend.
 */
export function PressPill({
  type = "checkbox",
  name,
  pressed,
  disabled = false,
  title,
  label,
  onPress,
  children,
  after,
}: {
  type?: "checkbox" | "radio";
  /** Radios of one question share it. */
  name?: string;
  pressed: boolean;
  disabled?: boolean;
  /** What choosing it means, where its own words are short. */
  title?: string;
  /** Its spoken name, where the words on it are an abbreviation. */
  label?: string;
  onPress: (on: boolean) => void;
  children: ReactNode;
  /** A quieter word after its own. */
  after?: string;
}) {
  return (
    <label
      title={title}
      className={`press inline-flex min-h-9 max-w-full cursor-pointer items-center gap-1.5 rounded-[1.125rem] px-3.5 py-1.5 text-body touch:min-h-11 has-[:disabled]:cursor-not-allowed has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-2 ${
        pressed ? "bg-(--place) font-semibold text-surface" : "bg-surface text-ink [&:not(:has(:disabled))]:hover:bg-surface/70"
      }`}
    >
      <input
        type={type}
        name={name}
        className="sr-only"
        checked={pressed}
        disabled={disabled}
        aria-label={label}
        onChange={(event) => onPress(event.target.checked)}
      />
      {pressed ? <Check aria-hidden className="-ml-0.5 size-4 shrink-0" /> : null}
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
      {after ? <span className={`text-meta font-normal ${pressed ? "" : "text-ink-muted"}`}>{after}</span> : null}
    </label>
  );
}

/** Around pills that stand on a white tile: one that is not pressed needs a ground of its own there. */
export const PILLS_ON_WHITE = "[&_label:not(:has(:checked))]:bg-app";
