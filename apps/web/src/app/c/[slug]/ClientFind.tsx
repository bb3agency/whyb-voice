"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, Search } from "lucide-react";

import { useToast } from "@/components/arc/toast";
import { useLatePart } from "@/lib/latePart";
import { say } from "@/lib/words/say";

const loadBody = () => import("./FindBody").then((module) => module.FindBody);

/**
 * Find (W7.4): Ctrl/Cmd+K, or the search button in the bar, opens one box for a person, one
 * of their calls, an agent, a campaign, an inbound line or a screen, with "Ask Pip" last.
 *
 * People and calls come from `POST /v1/find`, which matches a name, the last digits of a
 * number and a Telugu name typed in English letters; the term travels in the body and
 * only ever reaches a URL as an id. Agents, campaigns and lines are the lists their own
 * screens already read, ranked here. Every row only opens a screen; nothing is changed
 * from this box. The opener is a field from 1280px and an icon under it.
 */
export function ClientFind({ slug, keys = true }: { slug: string; /** False for the bar's second opener, drawn on a phone: two listeners opened two boxes. */ keys?: boolean }) {
  const [open, setOpen] = useState(false);
  const [isMac, setIsMac] = useState(false);
  const { toast } = useToast();
  const FindBody = useLatePart(loadBody, open, () => {
    setOpen(false);
    toast({ kind: "error", title: say("Find did not open"), description: say("Check your connection and try again.") });
  });

  useEffect(() => {
    if (!keys) return;
    setIsMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((was) => !was);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [keys]);

  // Pressed as the page came up on a slow line, the box is a second or two away: the press shows that it was taken.
  const waiting = open && !FindBody;
  const shortcut = isMac ? "⌘K" : say("Ctrl K");

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-busy={waiting || undefined}
        aria-keyshortcuts={keys ? "Control+K Meta+K" : undefined}
        aria-label={say("Find a person, call or screen")}
        className="press flex size-9 shrink-0 items-center justify-center gap-2.5 rounded-[10px] text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:size-11 xl:h-9.5 xl:w-full xl:shrink xl:justify-start xl:bg-ink/[0.04] xl:pl-3 xl:pr-2 xl:hover:bg-ink/[0.07]"
      >
        {waiting ? (
          <LoaderCircle aria-hidden className="size-4.75 shrink-0 motion-safe:animate-spin xl:size-4" />
        ) : (
          <Search aria-hidden className="size-4.75 shrink-0 xl:size-4" />
        )}
        <span className="hidden min-w-0 flex-1 truncate text-left text-body xl:block">{say("Find a person, call or page")}</span>
        <kbd aria-hidden className="hidden shrink-0 rounded-md border border-line bg-surface px-1.5 font-mono text-meta text-ink-muted xl:inline">
          {shortcut}
        </kbd>
      </button>
      {open && FindBody && <FindBody slug={slug} onClose={() => setOpen(false)} />}
    </>
  );
}

