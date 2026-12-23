"use client";

import type { ReactNode } from "react";

import { WriteReceipt } from "@/components/admin/writeEnd";
import { NoticeBox } from "@/components/ui";
import { outcomeUnknown } from "@/lib/api/afterWrite";
import { ApiProblem } from "@/lib/api/client";

/** Nobody knows whether the money moved: no reply, or the server failed part of the way. */
export function moneyInDoubt(error: unknown): boolean {
  return outcomeUnknown(error) || (error instanceof ApiProblem && error.status >= 500);
}

/**
 * The receipt of a write whose answer was lost, once the wallet read since shows it. It takes the
 * form's place as the real receipt does: a form left standing, with its button, would send a gift
 * or a part refund a second time.
 */
export function LandedReceipt({
  title,
  children,
  againLabel,
  onAgain,
  onClose,
}: {
  title: string;
  children: ReactNode;
  againLabel?: string;
  onAgain?: () => void;
  onClose?: () => void;
}) {
  return (
    <WriteReceipt againLabel={againLabel} onAgain={onAgain} onClose={onClose}>
      <NoticeBox tone="ok" title={title}>
        <p>The answer was lost on the way, but it went through. {children}</p>
      </NoticeBox>
    </WriteReceipt>
  );
}
