"use client";

import { TEXT_ACTION_SM } from "@/components/console/section";
import { formatCount } from "@/components/ui";

/** Under the first rows of a long list: the rest of it, and back. Nothing where all are shown. */
export function ShowAll({
  count,
  shown,
  all,
  onChange,
  listId,
}: {
  /** Every row there is. */
  count: number;
  /** How many of them are on the screen. */
  shown: number;
  all: boolean;
  onChange: (all: boolean) => void;
  listId: string;
}) {
  if (!all && count <= shown) return null;
  return (
    <div className="flex justify-end">
      <button
        type="button"
        className={`${TEXT_ACTION_SM} -mx-2`}
        aria-expanded={all}
        aria-controls={listId}
        onClick={() => onChange(!all)}
      >
        {all ? "Show fewer" : `Show all ${formatCount(count)}`}
      </button>
    </div>
  );
}
