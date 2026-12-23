import { SIGNUP_CONTACT_EMAIL } from "@/lib/signupConfig";

/** A link in the middle of a sentence. */
export const INLINE_LINK =
  "rounded-sm text-brand-strong underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand dark:text-brand-bright";

const WORDS = "contact us";

/** A sentence whose "contact us", if it has one, is the link to our mailbox. */
export function WithContactLink({ text }: { text: string }) {
  const at = text.indexOf(WORDS);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <a href={`mailto:${SIGNUP_CONTACT_EMAIL}`} className={`${INLINE_LINK} whitespace-nowrap`}>
        {WORDS}
      </a>
      {text.slice(at + WORDS.length)}
    </>
  );
}
