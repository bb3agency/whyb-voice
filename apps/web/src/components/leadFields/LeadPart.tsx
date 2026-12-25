"use client";

import type { ComponentProps, ReactNode } from "react";

import { FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { Section } from "@/components/console/section";

/**
 * One part of What is noted: a row that says what it holds and opens in place on the client's page, a panel
 * with its heading on the operator's. In a row the sentence and the button stand at the top of what opens,
 * because beside a folded name they would leave the value no room on a phone.
 */
export function LeadPart({
  row,
  id,
  title,
  description,
  info,
  action,
  value,
  aside,
  tone,
  icon,
  children,
}: {
  row: boolean;
  id: string;
  title: string;
  description?: ReactNode;
  info?: ReactNode;
  action?: ReactNode;
  /** In a row: what it holds now. */
  value?: ReactNode;
  /** In a row: what waits on the reader. */
  aside?: ReactNode;
  tone: ComponentProps<typeof FoldSection>["tone"];
  icon: ComponentProps<typeof FoldSection>["icon"];
  children: ReactNode;
}) {
  if (!row)
    return (
      <Section panel title={title} description={description} info={info} action={action}>
        {children}
      </Section>
    );
  return (
    <FoldSection id={id} title={title} tone={tone} icon={icon} info={info} value={value} aside={aside}>
      {description || action ? (
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <div className="min-w-0 text-body text-ink-muted">{description}</div>
          {action}
        </div>
      ) : null}
      {children}
    </FoldSection>
  );
}
