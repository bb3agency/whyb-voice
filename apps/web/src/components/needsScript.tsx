/**
 * What a page that only works with JavaScript says when the browser has it off. Without this
 * such a page stays on "Checking…" for ever.
 */
export function NeedsScript() {
  return (
    <noscript>
      <p className="border-b border-line bg-surface px-5 py-3 text-center text-body text-ink">
        This page needs JavaScript. Turn it on in your browser, then load the page again.
      </p>
    </noscript>
  );
}
