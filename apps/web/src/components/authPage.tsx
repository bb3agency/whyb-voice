"use client";

/**
 * The frame every authentication screen sits in. Presentation only — no session, no realm.
 *
 * One calm surface: the wordmark, the form in a card, and — on the client realm's screens
 * at desktop width — a panel showing the product the person is signing in to. The panel
 * is real console UI with illustrative data (`authShowcase.tsx`), never a stock picture,
 * and it is hidden below `lg`. Behind everything on the public doors runs the voice field
 * (`illustration/voiceWave.tsx`), on a phone and a desktop alike: lanes of ASCII speech
 * waveforms, dimmed behind the form column and the header and footer, under an opaque card.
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
import { BrandWordmark } from "@/components/brand";
import { LookMarker } from "@/components/lookMarker";
import { VoiceWave } from "@/components/illustration/voiceWave";
import { OfflineBanner } from "@/components/offline";

/** Words that stand outside the card, on the moving field: a piece of the page's own ground
 *  behind them, so no character of the field runs through them. */
const GROUNDED = "w-fit rounded-md bg-app px-3 py-1";
const FOOT_LINK =
  "inline-flex items-center rounded-sm py-1 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11";

export function AuthPageFrame({
  /** Names the realm under the wordmark, so an operator can see which door they are at. */
  realmLabel,
  /** Shown beside the form from `lg` up; omitted, the form is centred on its own. */
  aside,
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
  aside?: ReactNode;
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
  return (
    <div
      // A scroll box takes focus by itself in Chrome, which drew the browser's black outline
      // round the whole page. `relative`, so what is only for a screen reader (`sr-only` is
      // absolute) is held inside it: placed against the document instead, it gave the window a
      // second scrollbar beside this one.
      className={`relative isolate flex min-h-0 flex-1 flex-col overflow-y-auto focus-visible:outline-none ${ground === "surface" ? "bg-(--page)" : "bg-app"} ${still ? "[scrollbar-gutter:stable]" : ""}`}
    >
      {/* The public doors only: on `surface` the frame is a signed-in settings page that
          reads as part of the console, where a moving field is noise. `isolate` makes this
          box the stacking context, so the field's `z-below` paints above its background and
          below everything else in it. */}
      {ground === "app" && !still ? <VoiceWave className={aside ? "voice-field--split" : ""} /> : null}
      {/* Offline matters MORE here than inside the consoles: a sign-in that cannot reach
          the API fails with a message about the request, and a person who cannot see that
          their connection is gone reads it as "my password is wrong". */}
      <LookMarker />
      <OfflineBanner />
      <div
        className={`flex flex-1 flex-col ${
          aside ? "lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" : ""
        }`}
      >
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
          <footer className="flex justify-center px-5 pb-6 text-meta text-ink-muted">
            <div className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-1 ${ground === "app" ? GROUNDED : ""}`}>
              <Link href="/legal/privacy" className={FOOT_LINK}>
                Privacy
              </Link>
              <Link href="/legal/terms" className={FOOT_LINK}>
                Terms
              </Link>
              <BuildStamp className="basis-full text-center" />
            </div>
          </footer>
        </div>
        {aside ? (
          // As tall as the window, not as a long form beside it, so what it shows stays in view.
          <aside className="hidden min-w-0 overflow-hidden border-l border-line bg-brand-soft lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:justify-center">
            {aside}
          </aside>
        ) : null}
      </div>
    </div>
  );
}

/** The one line under the card: the other way in, or the way back. */
export function AuthFoot({ children }: { children: ReactNode }) {
  return <p className={`mx-auto mt-4 text-center text-body text-ink-muted ${GROUNDED}`}>{children}</p>;
}

/** The card a form sits in: one hairline, generous padding, no shadow (a resting panel has none). */
export function AuthCard({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5 rounded-xl border border-line bg-surface p-5 sm:p-7">
      {children}
    </div>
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
    <div className="space-y-1.5">
      <h1
        ref={heading}
        tabIndex={arrived ? -1 : undefined}
        className="text-balance text-title text-ink [overflow-wrap:anywhere] focus:outline-none"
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
