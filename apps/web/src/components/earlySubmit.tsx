import { headers } from "next/headers";

/** How often a held press is tried again while the page's own code is still on its way. */
const RETRY_MS = 150;

/**
 * Runs in the page before any of its files, so it may use nothing of ours and no syntax an old
 * browser cannot read.
 *
 * On a slow phone a form is on the screen seconds before the code that sends it. A press in that
 * time was the browser's own submission: the page loaded again with the box empty and no word of
 * why. Every form of ours is sent by our code, which stops the browser's own submission; one that
 * reaches the window not stopped was pressed too early. It is held and pressed again until our
 * code takes it. React keeps what was typed meanwhile.
 */
export const EARLY_SUBMIT_SCRIPT = `(function () {
  var held = null;
  function dim(button, on) {
    if (button && button.style) button.style.opacity = on ? "0.6" : "";
  }
  function again() {
    var press = held;
    if (!press) return;
    if (!press.form.isConnected) {
      held = null;
      return;
    }
    if (press.button && press.button.isConnected) press.form.requestSubmit(press.button);
    else press.form.requestSubmit();
  }
  addEventListener("submit", function (event) {
    var form = event.target;
    if (event.defaultPrevented) {
      if (held && held.form === form) {
        dim(held.button, false);
        held = null;
      }
      return;
    }
    if (!form || !form.requestSubmit || form.method === "dialog") return;
    event.preventDefault();
    held = { form: form, button: event.submitter || null };
    dim(held.button, true);
    setTimeout(again, ${RETRY_MS});
  });
})();`;

/** Beside `DeadPageGuard`, first in the body of every page. */
export async function EarlySubmitGuard() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <script
      nonce={nonce}
      // Browsers hide a nonce from the DOM after load, so hydration would report a mismatch.
      suppressHydrationWarning
      // Our own text and one constant of ours; nothing a person or the API wrote.
      dangerouslySetInnerHTML={{ __html: EARLY_SUBMIT_SCRIPT }}
    />
  );
}
