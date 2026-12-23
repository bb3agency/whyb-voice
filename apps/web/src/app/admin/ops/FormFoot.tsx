"use client";

import { Children, isValidElement, useEffect, useRef, type ReactNode } from "react";

import type { FeedbackStatus } from "@/components/arc/feedback";
import { useHoldDrawer, useInDrawer } from "@/components/console/drawer";
import { SECONDARY_BUTTON } from "@/components/ui";

/**
 * The foot of every form in the operator console: Cancel, then the main button last, at the
 * right; on a phone they share the width. A refusal stands directly over the buttons, where the
 * person who pressed one is looking, and is brought into view when the page has it off the window.
 *
 * While the main button works Cancel is grey and the drawer round the form stays open: the request
 * is gone, so closing would read as calling it off, and its answer would have nowhere to be said.
 *
 * In a `Drawer` the foot is pinned to the drawer's bottom edge, over a form of any length. The
 * form must be the drawer's only child and carry `DRAWER_FORM`.
 */
export const DRAWER_FORM = "flex min-h-full flex-col";

/** The form's fields, above the foot. A field reached with Tab stops clear of the pinned foot. */
export const DRAWER_FIELDS = "space-y-5 pb-5 [&_:is(input,textarea,select,button)]:scroll-mb-32";

/** Pulled out to the drawer's own edges, past the padding of the area it is pinned in. */
const PINNED =
  "sticky -bottom-4 z-sticky -mx-4 -mb-4 mt-auto border-t border-line bg-surface px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:-mx-5 sm:px-5 sm:pb-3";

export function FormFoot({
  problem,
  note,
  onCancel,
  cancelLabel = "Cancel",
  children,
}: {
  /** What went wrong with the last press, drawn over the buttons. Falsy when nothing did. */
  problem?: ReactNode;
  /** What is still missing, in a few words, or the setting's own second action. */
  note?: ReactNode;
  onCancel?: () => void;
  cancelLabel?: string;
  /** The main button: an `ActionButton` of `type="submit"`, whose `status` says when it is at work. */
  children: ReactNode;
}) {
  const drawer = useInDrawer();
  const sending = Children.toArray(children).some(
    (button) =>
      isValidElement<{ type?: string; status?: FeedbackStatus }>(button) &&
      button.props.type === "submit" &&
      button.props.status === "pending",
  );
  useHoldDrawer(sending);
  const said = useRef<HTMLDivElement>(null);
  const failed = Boolean(problem);
  useEffect(() => {
    if (failed) said.current?.scrollIntoView?.({ block: "nearest" });
  }, [failed]);
  return (
    <div className={drawer ? PINNED : "scroll-mb-4"}>
      {failed && (
        // A notice's coloured bar hangs left of its words, where a box that scrolls would cut it off.
        <div ref={said} className="-ml-3 mb-3 max-h-[40dvh] scroll-m-16 overflow-y-auto pl-3">
          {problem}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 max-sm:[&>button]:flex-auto">
        {note ? <div className="min-w-0 flex-1 text-meta text-ink-muted max-sm:basis-full">{note}</div> : null}
        {onCancel && (
          <button type="button" onClick={onCancel} disabled={sending} className={SECONDARY_BUTTON}>
            {cancelLabel}
          </button>
        )}
        {children}
      </div>
    </div>
  );
}
