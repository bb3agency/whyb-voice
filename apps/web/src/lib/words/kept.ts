/** That this browser last showed an account in Telugu, so its next opening asks for the words at once
 *  and does not begin in English. Names the account's address and nothing else. */
export const WORDS_KEPT = "whyb.words.";

/** On the document while such an account opens: the frame then stands without its English words
 *  (`console.css`) until the Telugu ones are here. Set before the page is drawn by `earlyScript`. */
export const WORDS_WAIT = "data-words-wait";

export function keptWords(slug: string): boolean {
  try {
    return window.localStorage.getItem(WORDS_KEPT + slug) === "te";
  } catch {
    return false;
  }
}

export function keepWords(slug: string, telugu: boolean): void {
  document.documentElement.toggleAttribute(WORDS_WAIT, telugu);
  try {
    if (telugu) window.localStorage.setItem(WORDS_KEPT + slug, "te");
    else window.localStorage.removeItem(WORDS_KEPT + slug);
  } catch {
    // Storage is closed: the words come with the account's answer.
  }
}
