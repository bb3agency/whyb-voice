"use client";

import { useRef, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { FoldSection, NOT_LOADED, type FoldTone } from "@/app/c/[slug]/campaigns/FoldSection";
import { Section } from "@/components/console/section";

/**
 * One section of Operations, as a row: what it holds now, and a chip when something is wrong. The row's
 * words carry the trouble too, because a phone has no room for the chip.
 *
 * Three ways for a row to stand open by itself. `alarm` is for what holds every client's calls or closes
 * the console to them: it opens the row whenever it begins, over a fold somebody made before. `owed`,
 * for a broken piece a person must mend, and a first read that failed open it on the page's first
 * answer, where nobody has folded it. Only the first: closing or opening it again with every poll would
 * hide the result of what somebody just pressed.
 */
export function ToolFold({
  id,
  title,
  tone,
  icon,
  description,
  info,
  read = "read",
  value,
  chip,
  done = false,
  alarm = false,
  owed = false,
  action,
  headingLevel = 2,
  children,
}: {
  id: string;
  title: string;
  tone: FoldTone;
  icon: LucideIcon;
  description?: ReactNode;
  info?: ReactNode;
  read?: "reading" | "read" | "failed";
  /** What it holds now. Not said while it is read, or after a read that failed. */
  value?: ReactNode;
  /** One word for what is wrong. */
  chip?: string | null;
  /** Read, and nothing is wrong in it. */
  done?: boolean;
  alarm?: boolean;
  owed?: boolean;
  /** The one button in reach while it is folded. */
  action?: ReactNode;
  /** 3 where a set-up step holds the panel: it is that step's work, so it stands open there. */
  headingLevel?: 2 | 3;
  children: ReactNode;
}) {
  // Once it has been read the fold stays the same one, whatever a later poll answers: a new key
  // there would empty the form somebody is filling in.
  const answered = useRef(read);
  if (answered.current !== "read") answered.current = read;
  if (headingLevel === 3) {
    return (
      <Section title={title} headingLevel={3} description={description} info={info}>
        {children}
      </Section>
    );
  }
  return (
    <FoldSection
      key={answered.current}
      id={id}
      title={title}
      tone={tone}
      icon={icon}
      hint={description}
      info={info}
      value={read === "reading" ? null : read === "failed" ? <Wrong>{NOT_LOADED()}</Wrong> : value}
      aside={read === "failed" ? "Look" : read === "read" ? (chip ?? undefined) : undefined}
      asideOnPhone={false}
      done={read === "read" && done}
      action={action}
      defaultOpen={owed || read === "failed" ? true : undefined}
      reveal={read === "read" && alarm ? 1 : 0}
    >
      {children}
    </FoldSection>
  );
}

/** The words of a row that say what is wrong. */
export function Wrong({ children }: { children: ReactNode }) {
  return <span className="font-semibold text-danger">{children}</span>;
}
