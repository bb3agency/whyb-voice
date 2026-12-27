import { Children, isValidElement, type ComponentProps, type ReactNode } from "react";

import { InfoTip } from "./infoTip";
import { PlainSection } from "./plainSection";

/** The words of a title that also holds a count or a badge, without the count. */
function wordsIn(title: ReactNode): string {
  return Children.toArray(title)
    .map((part) =>
      typeof part === "string" ? (/\p{L}/u.test(part) ? part : "") : isValidElement<{ children?: ReactNode }>(part) ? wordsIn(part.props.children) : "",
    )
    .join(" ");
}

/**
 * A HEADED BLOCK OF A SCREEN, WITH NO BOX AROUND IT.
 *
 * UX-DOCTRINE §1 already says a block that is prose, facts or one homogeneous list is a
 * plain `<section>`, not a `Card`; this is that section written once, so screens stop
 * reaching for a card because it was the only thing with a heading. Whitespace separates
 * sections (the screen stacks them `space-y-10`); hairlines separate rows inside one.
 *
 * - `title` is the user's question or job ("Calls today", "Accounts your agents use"),
 *   never our schema's noun.
 * - `icon` stands before the title: the logo of the service the block is about.
 * - `description` is ONE line. Reasoning belongs behind an ⓘ (`InfoTip`), not here.
 * - `info` is the reasoning behind an ⓘ beside the title (D-657). Never a compliance
 *   sentence or an error: those stay visible.
 * - `action` is a quiet link or secondary button about this block ("View all", "Add").
 *   The screen's one primary action never lives here (doctrine §4).
 * - `headingLevel` is 2 for a block on a page and 3 inside a settings section, whose
 *   label `SettingsLayout` already prints as the `h2`.
 *
 * - `panel` puts it on the white sheet of the WHYB look. Say it on every block of a converted
 *   screen, per section rather than by default, because many sections already hold a framed
 *   table or list. It does nothing inside another panel or on a route with the old look.
 *
 * ON A PHONE the description moves behind the ⓘ too: one line at desktop width is three
 * or four at 375px, and a screen of sections became a wall of grey text before its first
 * control. The words are one tap away and the controls come first.
 */
export function Section({ info, ...block }: Omit<ComponentProps<typeof PlainSection>, "tip"> & { info?: ReactNode }) {
  const { title, description, descriptionOnPhone = false } = block;
  const label = wordsIn(title).trim() || "this section";
  const folded = description && !descriptionOnPhone;
  const tip = info ? (
    <InfoTip label={label} afterWords>
      {folded ? <p className="sm:hidden">{description}</p> : null}
      {info}
    </InfoTip>
  ) : folded ? (
    <InfoTip label={label} afterWords className="sm:hidden">
      {description}
    </InfoTip>
  ) : null;
  return <PlainSection {...block} tip={tip} />;
}

export * from "./textAction";
