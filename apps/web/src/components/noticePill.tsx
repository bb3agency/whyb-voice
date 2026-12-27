"use client";

/**
 * A NOTICE ABOUT THE WHOLE CONSOLE, on one line at the head of the page (founder, 26 Dec 2026, D-1228):
 * what, then when or how much, then the one thing to do. A bar across the window said a sentence over
 * two lines on a phone, on every page, before the page itself.
 *
 * The line holds only what fits; pressed, it opens the full words (`details`) in a card under it.
 * `ShellNotices` stands them at the head of the page, the most urgent first, and puts how many more
 * there are at `data-more` of the first.
 */

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { Clock, Megaphone, Sparkles, TriangleAlert, X, type LucideIcon } from "lucide-react";

import type { FeedbackStatus } from "@/components/arc/actionButton";
import { TEXT_ACTION } from "@/components/console/textAction";
import { say } from "@/lib/words/say";

/** What a notice asks of the reader, by its colour: nothing, a look, or something now. */
export type NoticeTone = "news" | "good" | "info" | "look" | "stop";

const TONE: Record<NoticeTone, string> = {
  news: "evening",
  good: "green",
  info: "sea",
  look: "festival",
  stop: "",
};

export type NoticePillProps = {
  icon: LucideIcon;
  tone: NoticeTone;
  /** What, in a few words. */
  title: ReactNode;
  /** When, or how much. Cut where the line ends; the whole of it stands in `details`. */
  brief?: string | null;
  /** The full words, opened by pressing the line. Left out, the line is all there is. */
  details?: ReactNode;
  action?: { href: string; label: string; /** Heard after the label. */ about?: string };
  /** Left out for one that stays until it is over. */
  onDismiss?: () => void;
  dismissLabel?: string;
  dismissStatus?: FeedbackStatus;
  role?: "status" | "alert" | "region";
  /** The region's name when `role="region"`. */
  label?: string;
};

/** The most letters that still fit beside an action on a phone: "Minutes used up", "Ends tomorrow". */
const BESIDE_ACTION = 16;

export function NoticePill({
  icon: Icon,
  tone,
  title,
  brief,
  details,
  action,
  onDismiss,
  dismissLabel = say("Dismiss"),
  dismissStatus = "idle",
  role = "status",
  label,
}: NoticePillProps) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const busy = dismissStatus === "pending";
  const words = (
    <>
      <span className="min-w-0 truncate font-semibold text-ink">{title}</span>
      {/* On a phone the action takes its room, and three letters of a sentence would say nothing: pressed, it opens. */}
      {/* The title gives up nothing while there is a brief to cut: at a shrink of 999 it still lost a tenth of a pixel,
          and a browser ends a line that is a tenth short with an ellipsis. */}
      {brief ? <span className={`min-w-0 shrink-[99999] truncate text-ink-muted ${action && (brief?.length ?? 0) > BESIDE_ACTION ? "max-sm:sr-only" : ""}`}>{brief}</span> : null}
    </>
  );
  const line = "flex min-w-0 flex-1 items-baseline gap-2.5 text-left";
  return (
    <div role={role} aria-label={role === "region" ? label : undefined} data-tone={tone} className="w-full max-w-full sm:w-fit">
      <div className="flex h-10 items-center gap-2 rounded-full sm:gap-2.5 border border-line bg-surface pr-1.5 pl-1 text-body touch:h-12">
        <span
          aria-hidden
          data-place={TONE[tone] || undefined}
          className={`flex size-7.5 shrink-0 items-center justify-center rounded-full touch:size-9 ${
            tone === "stop" ? "bg-danger-soft text-danger" : "bg-(--place-tint) text-(--place)"
          }`}
        >
          <Icon className="size-4" />
        </span>
        {details ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen(!open)}
            className={`${line} h-full items-center! rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand`}
          >
            {words}
          </button>
        ) : (
          <p className={line}>{words}</p>
        )}
        {action ? (
          <Link href={action.href} {...(action.href.startsWith("http") ? { target: "_blank", rel: "noopener" } : {})} className={`${TEXT_ACTION} shrink-0 ${onDismiss ? "" : "pr-2.5"}`}>
            {action.label}
            {action.about ? <span className="sr-only"> {action.about}</span> : null}
          </Link>
        ) : null}
        <span data-more className="contents" />
        {onDismiss ? (
          <button
            type="button"
            aria-label={dismissLabel}
            aria-disabled={busy || undefined}
            onClick={busy ? undefined : onDismiss}
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:size-10"
          >
            <X aria-hidden className="size-4" />
          </button>
        ) : action || details ? null : (
          <span aria-hidden className="w-1.5" />
        )}
      </div>
      {details ? (
        <div id={detailsId} hidden={!open} className="mt-2 max-w-md rounded-card border border-line bg-surface p-4 text-body text-ink-muted shadow-overlay">
          {details}
        </div>
      ) : null}
    </div>
  );
}

/** A platform announcement as the server sends it (`AnnouncementOut`, D-869). */
export type PlatformAnnouncement = {
  headline: string | null;
  message: string;
  tone: "info" | "success" | "warning" | "critical";
  link_url: string | null;
  link_label: string | null;
};

const ANNOUNCED: Record<PlatformAnnouncement["tone"], Pick<NoticePillProps, "icon" | "tone"> & { title: string }> = {
  info: { icon: Megaphone, tone: "news", get title() { return say("News"); } },
  success: { icon: Sparkles, tone: "good", get title() { return say("Good news"); } },
  warning: { icon: Clock, tone: "look", get title() { return say("Heads up"); } },
  critical: { icon: TriangleAlert, tone: "stop", get title() { return say("Urgent"); } },
};

/**
 * The one mapping from a platform announcement to its notice, shared by the client shell that shows it
 * and the admin composer that previews it, so the preview cannot drift from what clients see. One
 * written before headlines says what kind it is. A link with no label reads "Learn more"; a critical
 * one is an alert.
 */
export function announcementNotice(
  announcement: PlatformAnnouncement,
): Pick<NoticePillProps, "icon" | "tone" | "title" | "brief" | "details" | "action" | "role"> {
  const kind = ANNOUNCED[announcement.tone];
  const title = announcement.headline ?? kind.title;
  return {
    icon: kind.icon,
    tone: kind.tone,
    title,
    brief: announcement.message,
    details: (
      <>
        <p className="font-semibold text-ink">{title}</p>
        <p className="mt-0.5 [overflow-wrap:anywhere]">{announcement.message}</p>
      </>
    ),
    action: announcement.link_url
      ? { href: announcement.link_url, label: announcement.link_label || "Learn more" }
      : undefined,
    role: announcement.tone === "critical" ? "alert" : "status",
  };
}
