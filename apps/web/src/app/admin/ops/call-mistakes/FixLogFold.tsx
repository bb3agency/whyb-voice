import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { FoldSection, NOT_LOADED, type FoldTone } from "@/app/c/[slug]/campaigns/FoldSection";
import { RowBody, RowValue } from "@/components/console/rowValue";
import { formatCount } from "@/components/ui";

/**
 * One of the healer's two fix logs, a folded row under the mistakes: they record what was done, while
 * the mistakes are what is left to do. What our team has to act on is said on the closed row
 * (`owed`), beside how many the log holds.
 */
export function FixLogFold({
  id,
  title,
  tone,
  icon,
  info,
  error,
  data,
  owed,
  children,
}: {
  id: string;
  title: string;
  tone: FoldTone;
  icon: LucideIcon;
  info: ReactNode;
  error: unknown;
  data: { items: readonly unknown[]; more: boolean } | undefined;
  owed?: string | null;
  children: ReactNode;
}) {
  return (
    <FoldSection
      // Keyed on the outcome, so a read that fails opens the row: an error is never hidden.
      key={error ? "failed" : "log"}
      id={id}
      title={title}
      tone={tone}
      icon={icon}
      info={info}
      value={
        error ? (
          <RowValue chip={NOT_LOADED()} tone="stop" />
        ) : data ? (
          <RowValue chip={owed} tone="stop">
            {data.items.length === 0 ? "None yet" : `${formatCount(data.items.length)}${data.more ? "+" : ""}`}
          </RowValue>
        ) : null
      }
      defaultOpen={Boolean(error)}
    >
      <RowBody>{children}</RowBody>
    </FoldSection>
  );
}
