"use client";

import Link from "next/link";
import { createContext, useContext } from "react";

import { SUPPORT_EMAIL } from "@/lib/companyFacts";
import { say } from "@/lib/words/say";

/** A link in the middle of a sentence. */
export const INLINE_LINK =
  "rounded-sm text-brand-strong underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand dark:text-brand-bright";

const WORDS = () => say("contact us");

/**
 * What stands for "contact us" on a console whose reader is us: our own mailbox is no help to its
 * owner. Null, the default, is a client or a visitor, who is given the mailbox.
 */
export type OwnWay = { words: string; href?: string };

export const OwnWayContext = createContext<OwnWay | null>(null);

/** A sentence whose "contact us", if it has one, is the way to somebody who can look. */
export function WithContactLink({ text }: { text: string }) {
  const own = useContext(OwnWayContext);
  const at = text.indexOf(WORDS());
  if (at < 0) return text;
  const look = `${INLINE_LINK} whitespace-nowrap`;
  return (
    <>
      {text.slice(0, at)}
      {own === null ? (
        <a href={`mailto:${SUPPORT_EMAIL}`} className={look}>
          {WORDS()}
        </a>
      ) : own.href ? (
        <Link href={own.href} className={look}>
          {own.words}
        </Link>
      ) : (
        own.words
      )}
      {text.slice(at + WORDS().length)}
    </>
  );
}
