"use client";

/**
 * The shell every Improve card sits in, on a campaign's and an Inbound line's Improve: a
 * title, one line saying what it does, an optional "more" tip, then the card's own state.
 * The state line under a card's action is always the same three kinds (`StateLine`): what it
 * is waiting for, what it found, what it did. The Diagnose cards draw their state from the
 * one `…/diagnosis` read (`WithDiagnosis`): loading, failed, then their own body.
 */

import type { ReactNode } from "react";

import { problemToast } from "@/components/arc/feedback";
import { InfoTip } from "@/components/console/infoTip";
import { Panel } from "@/components/console/panel";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { useHolderDiagnosis, type Holder, type HolderDiagnosis } from "@/lib/api/improve";
import { useClientRealm } from "@/lib/api/session";
import { useLook } from "@/lib/look";

export type ImproveCardProps = {
  slug: string;
  holder: Holder;
  canWrite: boolean;
  refusal?: string;
};

export function ImproveCard({
  title,
  hint,
  info,
  headingLevel = 3,
  children,
}: {
  title: string;
  hint: string;
  info?: ReactNode;
  /** 3 inside a campaign's or line's Improve; 2 on the account's Improve page. */
  headingLevel?: 2 | 3;
  children: ReactNode;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  // In the title's own line, as `Section`'s: held to its last word, and no taller than it.
  const heading = (size: string) => (
    <div className={`${size} [overflow-wrap:anywhere]`}>
      <Heading className={`inline ${size} text-ink`}>{title}</Heading>
      {info ? (
        <InfoTip label={title.toLowerCase()} align="start" afterWords>
          {info}
        </InfoTip>
      ) : null}
    </div>
  );
  // Campaigns draw this card too and keep the frame below.
  if (useLook()) {
    return (
      // The panel fills the section, so two cards side by side in a grid end on one line.
      <section aria-label={title} className="flex flex-col *:flex-1">
        <Panel>
          {heading(headingLevel === 2 ? "text-heading" : "text-body font-semibold")}
          <p className="mt-0.5 text-meta text-ink-muted">{hint}</p>
          <div className="mt-3">{children}</div>
        </Panel>
      </section>
    );
  }
  return (
    <section className="rounded-card border border-line p-4 sm:p-5" aria-label={title}>
      {/* The tip's 44px target hangs over its sides, as the rest of the product's does (`look.css`). */}
      <div className="touch:[&_[data-slot=info-tip]]:-mx-2.5">{heading("text-body font-semibold")}</div>
      <p className="mt-0.5 text-meta text-ink-muted">{hint}</p>
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** A failed move, said where it was pressed. */
export function MoveError({ error, fallback }: { error: unknown; fallback: string }) {
  if (error == null) return null;
  return (
    <p role="alert" className="mt-2 text-meta text-danger">
      {problemToast(error, fallback).description ?? fallback}
    </p>
  );
}

/** 0.4567 → "46%". */
export function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

/** The diagnosis for `holder`, or its loading or failed state in the card's place. */
export function WithDiagnosis({
  holder,
  label,
  children,
}: {
  holder: Holder;
  /** What is being read, for the skeleton's accessible name. */
  label: string;
  children: (data: HolderDiagnosis) => ReactNode;
}) {
  const { session } = useClientRealm();
  const diagnosis = useHolderDiagnosis(session, holder);
  if (diagnosis.isLoading) return <Skeleton rows={3} label={label} />;
  if (!diagnosis.data) {
    return <ProblemNotice what="What these calls show did not load." error={diagnosis.error} onRetry={() => void diagnosis.refetch()} />;
  }
  return <>{children(diagnosis.data)}</>;
}
