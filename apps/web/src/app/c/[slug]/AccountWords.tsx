"use client";

import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { SkipLink } from "@/components/skipLink";
import { useMe } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { keptWords, keepWords } from "@/lib/words/kept";
import { putWords, say, tellWordsChanged, watchWords, wordsInForce, wordsMark, type Words } from "@/lib/words/say";
import { loadTelugu, teluguHeld } from "@/lib/words/telugu";

/** The screens whose own words are in Telugu. On any other the frame is Telugu and the page English. */
const IN_TELUGU = /^\/c\/[^/]+(?:|\/calls(?:\/[^/]+)?|\/leads|\/attention|\/billing|\/appointments)\/?$/;

/**
 * Puts the console in the language this account chose (`lib/words/say`).
 *
 * An account on English passes straight through. One on Telugu waits, on the frame that was already
 * showing, until its words are here: they are asked for as soon as this browser remembers them from
 * the last visit, beside the answer that confirms it. Words that do not arrive leave the console in
 * English rather than shut.
 */
export function AccountWords({ waiting, children }: { waiting: ReactNode; children: ReactNode }) {
  const { session } = useClientRealm();
  const me = useMe(session);
  const slug = session.orgSlug;
  const [kept] = useState(() => keptWords(slug));
  const told = me.data?.organization?.app_language;
  // Before the account has answered, and where it could not, what it chose last time stands.
  const telugu = me.data ? told === "te-IN" : kept;
  const [words, setWords] = useState<Words | "lost" | null>(teluguHeld);

  useEffect(() => {
    if (me.data) keepWords(slug, telugu);
  }, [me.data, slug, telugu]);
  useEffect(() => {
    if (!telugu || words !== null) return undefined;
    let open = true;
    loadTelugu().then(
      (it) => open && setWords(it),
      () => open && setWords("lost"),
    );
    return () => {
      open = false;
    };
  }, [telugu, words]);

  const inForce = telugu && words !== "lost" ? words : null;
  // While rendering, because everything under this words itself as it renders.
  putWords(inForce);
  useLayoutEffect(() => {
    // Again once drawn: the account left a moment ago takes its own words away as it goes.
    putWords(inForce);
    tellWordsChanged();
    return () => {
      putWords(null);
      tellWordsChanged();
    };
  }, [inForce]);

  if (telugu && words === null) return waiting;
  return (
    <Said key={inForce ? "te" : "en"} telugu={inForce !== null}>
      {children}
    </Said>
  );
}

/** Tells the browser and a screen reader which language the page is in. */
function Said({ telugu, children }: { telugu: boolean; children: ReactNode }) {
  const here = usePathname();
  const lang = telugu && IN_TELUGU.test(here) ? "te" : "en";
  useLayoutEffect(() => {
    document.documentElement.lang = lang;
    return () => {
      document.documentElement.lang = "en";
    };
  }, [lang]);
  return children;
}

/** The skip link stands before the session is known, so outside `AccountWords`: it is told instead. */
export function WordedSkipLink() {
  useSyncExternalStore(watchWords, wordsInForce, () => null);
  return <SkipLink words={say("Skip to main content")} mark={wordsMark()} />;
}
