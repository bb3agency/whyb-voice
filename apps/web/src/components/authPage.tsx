"use client";

/**
 * The frame every authentication screen sits in. Presentation only — no session, no realm.
 *
 * A public door is two halves: the form on plain white under our mark, and a picture
 * (`authn/doorPicture.tsx`) where the voice field moves. On a phone the picture is a band above
 * the form. The form comes first in the document, so a keyboard and a screen reader start there.
 * `data-door` marks that half: the shared fields and buttons take their round shape from it.
 *
 * `/auth/**`, `/signup` and the admin door are outside both app shells: `/c` and `/admin`
 * each own a `fixed inset-0` layout and an auth page has neither. `globals.css` sets
 * `html, body { overflow: hidden }` for those shells, so a page that simply grows is
 * silently clipped at the fold — and on a sign-in page the clipped part is the password
 * field. Hence `flex-1 min-h-0 overflow-y-auto` on the outermost box.
 */

import { useEffect, useRef, type ReactNode } from "react";

import Link from "next/link";

import { BuildStamp } from "@/components/UpdateWatcher";
import { BrandIcon, BrandWordmark } from "@/components/brand";
import { LookMarker } from "@/components/lookMarker";
import { DoorPicture } from "@/components/authn/doorPicture";
import { OfflineBanner } from "@/components/offline";

const FOOT_LINK =
  "inline-flex items-center rounded-sm py-1 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11";

export function AuthPageFrame({
  /** Names the realm under the wordmark, so an operator can see which door they are at. */
  realmLabel,
  /** Whether the picture says what an agent does. Off on the operator's doors, which name the console instead. */
  about = true,
  /** `form` for one with sentences to read as well as fields (setting a business up); `page` for settings rows, whose values stand beside their names. */
  width = "narrow",
  ground = "app",
  /** No moving field behind it: a form to read and think over, not a door to pass through. It
   *  starts at the top and keeps the scrollbar's room, so a form taller than its own wait stands
   *  exactly where the wait stood. */
  still = false,
  children,
}: {
  realmLabel?: string;
  about?: boolean;
  width?: "narrow" | "form" | "page";
  /**
   * `surface` for a signed-in settings page, which reads as part of the console: it stands
   * on the console's own `--page` ground (white in the khata look, the canvas under its white
   * panels in the WHYB look). `app` for the public doors, where the form is a bounded card
   * that needs the ground to stand on.
   */
  ground?: "app" | "surface";
  still?: boolean;
  children: ReactNode;
}) {
  const door = ground === "app" && !still;
  const frame = (inside: ReactNode) => (
    <div
      // A scroll box takes focus by itself in Chrome, which drew the browser's black outline
      // round the whole page. `relative`, so what is only for a screen reader (`sr-only` is
      // absolute) is held inside it: placed against the document instead, it gave the window a
      // second scrollbar beside this one.
      className={`relative isolate flex min-h-0 flex-1 flex-col overflow-y-auto focus-visible:outline-none ${door ? "bg-surface" : ground === "surface" ? "bg-(--page)" : "bg-app"} ${still ? "[scrollbar-gutter:stable]" : ""}`}
    >
      {/* Offline matters MORE here than inside the consoles: a sign-in that cannot reach
          the API fails with a message about the request, and a person who cannot see that
          their connection is gone reads it as "my password is wrong". */}
      <LookMarker />
      <OfflineBanner />
      {inside}
    </div>
  );
  const footer = (
    <footer className="flex justify-center px-5 pb-6 text-meta text-ink-muted">
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
        <Link href="/legal/privacy" className={FOOT_LINK}>
          Privacy
        </Link>
        <Link href="/legal/terms" className={FOOT_LINK}>
          Terms
        </Link>
        <BuildStamp className="basis-full text-center" />
      </div>
    </footer>
  );
  if (door) {
    return frame(
      <div className="flex flex-1 flex-col lg:grid lg:grid-cols-2">
        <div data-door="" className="group/door flex min-w-0 flex-1 flex-col">
          <main className="mx-auto flex w-full max-w-[26rem] flex-1 flex-col px-5 pt-5 pb-8 sm:justify-center sm:px-8 sm:py-10">
            <Link
              href="/"
              aria-label="WHYB Voice"
              className="mx-auto mb-5 flex rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-4 sm:mb-7"
            >
              <BrandIcon size={56} />
            </Link>
            {!about && realmLabel ? <p className="-mt-2 mb-4 text-center text-body text-ink-muted">{realmLabel}</p> : null}
            {children}
          </main>
          {footer}
        </div>
        <DoorPicture about={about} />
      </div>,
    );
  }
  return frame(
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-center justify-between gap-4 px-5 pt-5 sm:px-8 sm:pt-7">
        {/* The wordmark is the link's whole content, so its `alt` is the link's
            accessible name — "WHYB Voice". */}
        <Link
          href="/"
          className={`flex items-center rounded-md touch:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${ground === "surface" ? "focus-visible:ring-offset-(--page)" : "focus-visible:ring-offset-app"}`}
        >
          <BrandWordmark height={36} />
        </Link>
        {realmLabel ? <span className="text-meta font-emphasis text-ink-muted">{realmLabel}</span> : null}
      </header>
      <main
        className={`mx-auto flex w-full flex-1 flex-col justify-start px-5 py-8 sm:py-10 sm:px-8 ${still ? "" : "sm:justify-center"} ${
          { narrow: "max-w-[27rem]", form: "max-w-[34rem]", page: "max-w-2xl" }[width]
        }`}
      >
        {children}
      </main>
      {footer}
    </div>,
  );
}

/** The line under the form: the other way in, or the way back. */
export function AuthFoot({ children }: { children: ReactNode }) {
  return <p className="mx-auto mt-6 text-center text-body text-ink-muted">{children}</p>;
}

/** What a door holds, one thing under another. It stands on the page's own white, so it draws no box. */
export function AuthCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5">{children}</div>
  );
}

/**
 * The screen's one heading and the sentence under it.
 *
 * `arrived` for a heading that took the place of a form when it was answered: the control
 * that had focus is gone, so focus comes here, which also reads the outcome out.
 */
export function AuthHeading({
  title,
  lead,
  arrived = false,
}: {
  title: string;
  lead?: ReactNode;
  arrived?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (arrived) heading.current?.focus();
  }, [arrived]);
  return (
    <div className="space-y-2 group-data-door/door:mb-1 group-data-door/door:text-center">
      <h1
        ref={heading}
        tabIndex={arrived ? -1 : undefined}
        className="text-balance text-title text-ink [overflow-wrap:anywhere] focus:outline-none group-data-door/door:text-[1.75rem] group-data-door/door:leading-9 group-data-door/door:tracking-[-0.02em]"
      >
        {keepHyphenatedWhole(title)}
      </h1>
      {lead ? <p className="text-balance text-body text-ink-muted">{typeof lead === "string" ? keepHyphenatedWhole(lead) : lead}</p> : null}
    </div>
  );
}

/**
 * Balanced words break at a hyphen when that evens the lines, which on a narrow card leaves
 * "sign-" on one line and "in" on the next. Each hyphenated word is kept on one line instead;
 * the text is unchanged.
 */
function keepHyphenatedWhole(words: string): ReactNode {
  return words.split(/(\S+-\S+)/).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
