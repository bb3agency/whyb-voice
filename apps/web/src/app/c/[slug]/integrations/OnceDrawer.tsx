"use client";

import { useState, type ReactNode } from "react";

import { Drawer } from "@/components/console/drawer";
import { NoticeBox, PRIMARY_BUTTON } from "@/components/ui";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/**
 * A secret we show once. Escape, the scrim and the cross are one stray press from losing it for
 * good, so they say so instead of closing: only "I've saved it" closes this drawer.
 */
export function OnceDrawer({
  open,
  title,
  onSaved,
  children,
}: {
  open: boolean;
  title: string;
  onSaved: () => void;
  children: ReactNode;
}) {
  const [held, setHeld] = useState(false);
  // A reload would take the only copy with it, so the browser asks first.
  useUnsavedGuard(open);
  const saved = () => {
    setHeld(false);
    onSaved();
  };
  return (
    <Drawer
      open={open}
      onClose={() => setHeld(true)}
      dirty={false}
      title={title}
      description="Copy it now. We cannot show it again."
      width="md"
      footer={
        <button type="button" onClick={saved} className={PRIMARY_BUTTON}>
          I&apos;ve saved it
        </button>
      }
    >
      <div className="space-y-3 text-body">
        {held ? (
          <NoticeBox tone="warn" role="alert" title="Copy it before you close">
            Then press “I&apos;ve saved it”.
          </NoticeBox>
        ) : null}
        {children}
      </div>
    </Drawer>
  );
}
