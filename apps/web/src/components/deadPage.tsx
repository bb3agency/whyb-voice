import { headers } from "next/headers";

import { BUILD, CHUNK_RELOAD_KEY, CHUNK_RETRY_WINDOW_MS } from "@/lib/buildInfo";

/** Long enough for the page's other files to arrive, and for a signal that blinked to be back. */
const SETTLE_MS = 800;
/** After the page has loaded: long enough for a slow phone to have started a page that can start. */
const START_MS = 2_000;

/**
 * Runs in the page before any of its files, so it may use nothing of ours and no syntax an old
 * browser cannot read.
 *
 * A browser holds this script back until the style sheets are there, and a file can fail before
 * that with nobody listening. So once the page has loaded it also asks the browser's own record
 * of what arrived. A page React has taken over works, whatever failed beside it, and is left be.
 *
 * It listens only until the page has loaded: a file asked for later is `UpdateWatcher`'s, which
 * is running by then. The two share the note of the last reload, so neither starts a loop. A
 * page of the website reads whole without its script, so nothing is laid over it.
 */
export const DEAD_PAGE_SCRIPT = `(function () {
  var key = ${JSON.stringify(CHUNK_RELOAD_KEY)}, build = ${JSON.stringify(BUILD.commit)}, here = location.href, failed = false;
  function reload() {
    // A link's one-time code leaves the address as soon as it is read, so the page is opened at the address it came with.
    if (location.href === here) location.reload();
    else location.replace(here);
  }
  function triedJustNow() {
    try {
      var last = (sessionStorage.getItem(key) || "").split("@");
      if (last[0] === build && Date.now() - Number(last[1]) < ${CHUNK_RETRY_WINDOW_MS}) return true;
      sessionStorage.setItem(key, build + "@" + Date.now());
      return false;
    } catch (refused) {
      return true;
    }
  }
  function say() {
    if (document.querySelector("[data-marketing-root]")) return;
    var bar = document.createElement("div"), words = document.createElement("span"), button = document.createElement("button");
    bar.setAttribute("role", "alert");
    bar.style.cssText = "position:fixed;left:16px;right:16px;bottom:16px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:center;padding:12px 16px;border:1px solid;border-radius:12px;background:var(--surface,Canvas);color:var(--text,CanvasText);font:16px system-ui,sans-serif";
    words.textContent = "This page did not load fully.";
    button.type = "button";
    button.textContent = "Load it again";
    button.style.cssText = "min-height:44px;padding:0 16px;border:1px solid;border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer";
    button.onclick = reload;
    bar.appendChild(words);
    bar.appendChild(button);
    document.body.appendChild(bar);
  }
  function alive() {
    var part = document.querySelector("main *");
    return !!part && Object.keys(part).some(function (name) { return name.indexOf("__react") === 0; });
  }
  function neverCame(el) {
    var file = el.src || el.href, entry = performance.getEntriesByName(file)[0];
    if (el.noModule || file.indexOf("/_next/") < 0) return false;
    return !entry || entry.responseStatus >= 400 || (!entry.responseStatus && entry.decodedBodySize === 0);
  }
  function anyNeverCame() {
    // A browser that keeps no record says nothing about any file.
    if (!window.performance || !performance.getEntriesByType || !performance.getEntriesByType("resource").length) return false;
    return Array.prototype.some.call(document.querySelectorAll("script[src],link[rel=stylesheet]"), neverCame);
  }
  function settle() {
    if (navigator.onLine === false) {
      addEventListener("online", reload);
      say();
    } else if (triedJustNow()) say();
    else reload();
  }
  function onError(event) {
    var el = event.target, file = el && (el.src || el.href);
    if (failed || typeof file !== "string" || file.indexOf("/_next/") < 0) return;
    var style = el.tagName === "LINK" && el.rel === "stylesheet";
    if (el.tagName !== "SCRIPT" && !style) return;
    failed = true;
    setTimeout(function () {
      if (style || !alive()) settle();
      else failed = false;
    }, ${SETTLE_MS});
  }
  addEventListener("error", onError, true);
  addEventListener("load", function () {
    removeEventListener("error", onError, true);
    setTimeout(function () {
      if (!failed && !alive() && anyNeverCame()) settle();
    }, ${START_MS});
  });
})();`;

/**
 * First in the body of every page. One file that does not arrive (a weak signal, a file a
 * release has removed) stops the whole page from starting: it stood on "Checking…" for ever,
 * with nothing to press. It is loaded again once; if that fails too, the page says so.
 */
export async function DeadPageGuard() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <script
      nonce={nonce}
      // Browsers hide a nonce from the DOM after load, so hydration would report a mismatch.
      suppressHydrationWarning
      // Our own text and two constants of ours; nothing a person or the API wrote.
      dangerouslySetInnerHTML={{ __html: DEAD_PAGE_SCRIPT }}
    />
  );
}
