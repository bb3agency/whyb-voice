"use client";

import { Children, isValidElement, useEffect, useRef, type ReactNode } from "react";

import { useHoldDrawer } from "@/components/console/drawer";
import { CopyButton } from "@/components/interior/copy-button";
import { PRIMARY_BUTTON, ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import { Why } from "@/components/why";

/**
 * THE END OF AN OPERATOR'S FORM: the refusal, directly above the button that was pressed.
 *
 * A refusal drawn above a button pushes that button down, on a phone off the screen while it
 * still holds focus, so both are scrolled back into view together.
 */
export function FormEnd({
  error,
  failure,
  children,
}: {
  /** The last refusal, or null. */
  error: unknown;
  /** How to draw it, where `ProblemNotice` is not the right notice (a step-up answer). */
  failure?: ReactNode;
  /** The button, and any line that belongs to it. */
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  // While its button works, a drawer round the form stays open: closed, the receipt has nowhere to
  // stand, and a form opened anew would send the same money again.
  useHoldDrawer(
    Children.toArray(children).some(
      (child) => isValidElement<{ type?: string; status?: string }>(child) && child.props.type === "submit" && child.props.status === "pending",
    ),
  );
  useEffect(() => {
    if (error != null) box.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);
  return (
    <div ref={box} className="scroll-my-4 space-y-3">
      {error != null && (failure ?? <ProblemNotice error={error} />)}
      {children}
    </div>
  );
}

/**
 * WHAT STANDS IN A FORM'S PLACE once its write went through: the receipt, and nothing left to
 * press twice. The warnings above the button ("There is no undo") go with the form, since
 * beside a receipt they read as if the act were still to come.
 *
 * It takes focus and the view, because the button that held focus left with the form.
 */
export function WriteReceipt({
  children,
  againLabel,
  onAgain,
  onClose,
  label = "Result",
}: {
  children: ReactNode;
  /** What it is called as focus lands on it: the receipt's own first line where it has one. */
  label?: string;
  /** The next act of the same kind ("Record another payment"); left out when there is none. */
  againLabel?: string;
  onAgain?: () => void;
  onClose?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    box.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label={label} className="scroll-my-4 space-y-4 outline-none">
      {children}
      <div className="flex flex-wrap gap-2">
        {onClose && (
          <button type="button" className={PRIMARY_BUTTON} onClick={onClose}>
            Close
          </button>
        )}
        {onAgain && againLabel && (
          <button type="button" className={SECONDARY_BUTTON} onClick={onAgain}>
            {againLabel}
          </button>
        )}
      </div>
    </div>
  );
}

/** The ids behind a receipt: one to a line, whole, each with its copy button. */
export function ReceiptIds({ ids, children }: { ids: { label: string; value: string }[]; children?: ReactNode }) {
  return (
    <Why label="Details" className="mt-1">
      {children}
      <dl className="space-y-1">
        {ids.map((id) => (
          <div key={id.label} className="flex flex-wrap items-center gap-x-2">
            <dt>{id.label}</dt>
            <dd className="flex min-w-0 items-center gap-1">
              <span className="min-w-0 break-all font-mono text-ink">{id.value}</span>
              <CopyButton value={id.value} label={`Copy ${id.label.toLowerCase()}`} />
            </dd>
          </div>
        ))}
      </dl>
    </Why>
  );
}
