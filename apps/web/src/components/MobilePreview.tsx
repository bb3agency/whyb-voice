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
 * It is offered only from 1024px up (the account menu) and never inside the frame itself. It is a look, not a
 * setting: every visit starts wide, so nobody opens their console and finds it in a small frame.
 */

import { X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { SECONDARY_BUTTON_SM } from "@/components/ui";
import { useFocusTrap } from "@/lib/focusTrap";
import { useMediaQuery } from "@/lib/useMediaQuery";

/** The screen of a common phone. The height gives way to a shorter window. */
const PHONE = { w: 390, h: 844 };
const LABEL = "Phone view";

/**
 * Whether the phone view is offered here (a wide window that is not itself the frame), what opens it,
 * and the frame to draw while it is open.
 */
export function usePhoneView(): { offered: boolean; open: () => void; frame: ReactNode } {
  const [framed, setFramed] = useState(true);
  const [open, setOpen] = useState(false);
  const wide = useMediaQuery("(min-width: 64rem)");
  useEffect(() => setFramed(window.self !== window.top), []);
  return {
    offered: wide && !framed,
    open: () => setOpen(true),
    frame: open ? <PhoneFrame onClose={() => setOpen(false)} /> : null,
  };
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
        <iframe
          title="This page on a phone"
          src={src}
          // The focus trap finds what it can reach by `tabindex`, and the page inside must be reachable.
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          onLoad={(event) => closeFromInside(event.currentTarget.contentWindow)}
          className="block h-full w-full border-0"
        />
      </div>
    </div>,
    document.body,
  );
}
