"use client";

/**
 * What the account Improve page's cards share: the one `GET /v1/improve` read, drawn by each
 * card as loading, failed, then its own body (`WithAccountImprove`), and the card props.
 * The read is one query, so the cards on a page make one request between them.
 */

import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { RowValue } from "@/components/console/rowValue";
import { FoldSection, NOT_LOADED, type FoldTone } from "@/app/c/[slug]/campaigns/FoldSection";
import { ProblemNotice, Skeleton, type NoticeTone } from "@/components/ui";
import { useAccountImprove, type AccountImprove } from "@/lib/api/accountImprove";
import { useClientRealm } from "@/lib/api/session";
import { clockRange } from "@/lib/clock";

export type AccountCardProps = {
  slug: string;
};

/** What a card's folded row says: its answer, and what is left to do about it. */
export interface RowSays {
  value: string | null;
  chip?: { tone: NoticeTone; words: string } | null;
  /** Looked at, with nothing to do. */
  done?: boolean;
}

/** One card of the page as a row that says its answer; its figures and buttons are inside. */
export function AccountRow({
  id,
  title,
  tone,
  icon,
  hint,
  info,
  says,
  children,
}: {
  id: string;
  title: string;
  tone: FoldTone;
  icon: LucideIcon;
  hint: string;
  info?: ReactNode;
  says: RowSays;
  children: ReactNode;
}) {
  return (
    <FoldSection
      id={id}
      title={title}
      tone={tone}
      icon={icon}
      hint={hint}
      info={info}
      done={says.done}
      value={
        <RowValue chip={says.chip?.words} tone={says.chip?.tone}>
          {says.value}
        </RowValue>
      }
    >
      {children}
    </FoldSection>
  );
}

/** `say` over the read the cards share, once there is one. */
export function useRowSays(say: (data: AccountImprove) => RowSays): RowSays {
  const read = useAccountImprove(useClientRealm().session);
  if (read.data) return say(read.data);
  return { value: read.isLoading ? null : NOT_LOADED() };
}

export function WithAccountImprove({
  label,
  children,
}: {
  /** What is being read, for the skeleton's accessible name. */
  label: string;
  children: (data: AccountImprove) => ReactNode;
}) {
  const { session } = useClientRealm();
  const read = useAccountImprove(session);
  if (read.isLoading) return <Skeleton rows={3} label={label} />;
  if (!read.data) return <ProblemNotice what="Your campaign figures did not load." error={read.error} onRetry={() => void read.refetch()} />;
  return <>{children(read.data)}</>;
}

/** The server writes hours as "10:00-13:00"; the console says "10am to 1pm". Other words pass as they are. */
export function hoursWords(value: string): string {
  const [start, end, more] = value.split("-");
  return start && end && more === undefined ? clockRange(start, end) : value;
}

/** "1 campaign" / "3 campaigns and lines", for a count of holders. */
export function holdersWord(n: number): string {
  return n === 1 ? "1 campaign or line" : `${n} campaigns and lines`;
}

/** The muted one-liner every empty and too-few state uses. */
export function Quiet({ children }: { children: ReactNode }) {
  return <p className="text-meta text-ink-muted">{children}</p>;
}
