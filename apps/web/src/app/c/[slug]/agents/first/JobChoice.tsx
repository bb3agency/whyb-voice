import { CHOICE_OFF, CHOICE_ON } from "@/components/console/choiceCard";
import type { JobCard } from "@/lib/firstAgent";

/**
 * One job an agent can do first, as a card: its mark and name on one line, then the three things
 * that happen. A real radio underneath. The first card and "What first?" draw the same one.
 */
export function JobChoice({
  card,
  name,
  checked,
  disabled = false,
  onChange,
}: {
  card: JobCard;
  /** The radio group's name. */
  name: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  const Icon = card.icon;
  return (
    <label
      className={`press flex cursor-pointer flex-col gap-2 rounded-card border px-3 py-2.5 transition-[border-color,box-shadow] duration-(--duration-fast) has-[:disabled]:cursor-default has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-app ${
        checked ? CHOICE_ON : CHOICE_OFF
      }`}
    >
      <input
        type="radio"
        name={name}
        value={card.job}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="sr-only"
      />
      <span className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg transition-colors duration-(--duration-fast) ${
            checked ? "bg-brand-strong text-white" : "bg-brand-soft text-brand-strong"
          }`}
        >
          <Icon className="h-4 w-4" strokeWidth={1.75} />
        </span>
        <span className="min-w-0 text-body font-semibold text-ink">{card.title}</span>
      </span>
      {/* The pictures say again what the name says, so they are hidden from the radio's name. No
          arrows between them: where the three wrap, an arrow at the start of a line reads as a
          fourth step. */}
      <span aria-hidden className="flex flex-wrap items-center gap-1.5">
        {card.flow.map((link) => {
          const LinkIcon = link.icon;
          return (
            <span
              key={link.label}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-line bg-surface px-2 text-meta text-ink-muted"
            >
              <LinkIcon className="h-3 w-3 shrink-0 text-brand-strong" />
              {link.label}
            </span>
          );
        })}
      </span>
    </label>
  );
}
