import { MAIN_CONTENT_ID } from "@/lib/mainContent";

/**
 * "Skip to main content" — WCAG 2.4.1 Bypass Blocks, Level A.
 *
 * The client sidebar is 21 links across four groups, the admin sidebar 7, plus the
 * collapse and drawer buttons and the notification bell, and all of it precedes `<main>`
 * in the DOM on every one of ~30 screens. A keyboard or screen-reader user paid that Tab
 * cost on every single navigation.
 *
 * Visually hidden until focused (`sr-only` / `focus:not-sr-only`) rather than permanently
 * visible or permanently hidden: a permanently hidden one is the well-known failure mode
 * where the link exists for axe and not for the person using it, and 2.4.1 is satisfied
 * by a mechanism that is available, which a control nobody can see is not.
 *
 * The target `<main>` carries `tabIndex={-1}`. Following a fragment moves the browser's
 * scroll position but only moves FOCUS if the target is focusable — without it, the next
 * Tab continues from the skip link and lands back in the navigation, which is the bug
 * that makes skip links famously not work.
 */
/** `words` and `mark` are the client console's, in the language its account reads. */
export function SkipLink({ words = "Skip to main content", mark }: { words?: string; mark?: { lang?: string; translate?: "no" } }) {
  return (
    <a
      {...mark}
      href={`#${MAIN_CONTENT_ID}`}
      className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-toast focus:rounded-md focus:border focus:border-line focus:bg-surface focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-ink focus:shadow-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong"
    >
      {words}
    </a>
  );
}
