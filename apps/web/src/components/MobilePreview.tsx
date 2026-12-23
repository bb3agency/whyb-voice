"use client";

/**
 * THE PHONE VIEW, on a desktop browser (global rule 13; founder, 16 Nov 2026: "give an option
 * at the top to see how it looks in a mobile, by default … wide screen mode. Do not give this
 * option when viewing on a mobile screen").
 *
 * It is the same page in a frame 390px wide, not this page squeezed: the layout
 * switches on the WINDOW's width (Tailwind's media queries), so only a frame of phone width
 * shows what a phone shows. The frame is our own origin, which `frame-ancestors 'self'` and
 * the edge's `X-Frame-Options: SAMEORIGIN` allow and every other origin is still refused.
 *
 * The button is shown only from 1024px up and never inside the frame itself. It is a look, not a
 * setting: every visit starts wide, so nobody opens their console and finds it in a small frame.
 */

import { Smartphone, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { SECONDARY_BUTTON_SM } from "@/components/ui";
import { useFocusTrap } from "@/lib/focusTrap";

/** The screen of a common phone. The height gives way to a shorter window. */
const PHONE = { w: 390, h: 844 };
const LABEL = "Phone view";

export function PhoneViewButton() {
  const [framed, setFramed] = useState(true);
  const [open, setOpen] = useState(false);
  useEffect(() => setFramed(window.self !== window.top), []);
  if (framed) return null;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={LABEL}
        title={LABEL}
        onClick={() => setOpen(true)}
        className="press hidden h-9 w-9 items-center justify-center rounded-md border border-line bg-surface text-ink-muted hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:h-11 touch:w-11 lg:flex"
      >
        <Smartphone aria-hidden className="h-4 w-4" />
      </button>
      {open && <PhoneFrame onClose={() => setOpen(false)} />}
    </>
  );
}

function PhoneFrame({ onClose }: { onClose: () => void }) {
  const [src] = useState(() => window.location.href);
  const panel = useRef<HTMLDivElement>(null);
  useFocusTrap(panel, true, onClose);
  // Keys pressed in the page inside never reach this one, so its Escape is listened for there, and
  // left to a dialog or a menu that is open in it.
  const closeFromInside = (page: Window | null) => {
    const layers = () => Array.from(page?.document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]') ?? []);
    page?.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape" && !layers().some((layer) => layer.checkVisibility?.() !== false)) onClose();
      },
      true,
    );
  };
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-modal="true"
      aria-label={LABEL}
      tabIndex={-1}
      className="fixed inset-0 z-modal hidden flex-col items-center gap-3 bg-ink/60 p-4 lg:flex"
    >
      <button type="button" onClick={onClose} className={`${SECONDARY_BUTTON_SM} shrink-0`}>
        <X aria-hidden className="h-4 w-4" />
        Back to wide
      </button>
      <div
        className="min-h-0 w-full flex-1 overflow-hidden rounded-[2.5rem] border-[10px] border-ink bg-surface shadow-card"
        style={{ maxWidth: PHONE.w + 20, maxHeight: PHONE.h + 20 }}
      >
        {/* The focus trap finds what it can reach by `tabindex`, and the page inside must be reachable. */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        <iframe
          title="This page on a phone"
          src={src}
          tabIndex={0}
          onLoad={(event) => closeFromInside(event.currentTarget.contentWindow)}
          className="block h-full w-full border-0"
        />
      </div>
    </div>,
    document.body,
  );
}
