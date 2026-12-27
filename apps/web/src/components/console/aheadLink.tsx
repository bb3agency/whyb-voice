"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

import { useReadAhead } from "@/lib/readAhead";

/**
 * A link of the console's own menus that fetches its page the moment the person turns to it: a mouse
 * that rests on it, a finger that presses it, the keyboard that reaches it (`useReadAhead`).
 *
 * Every console page is drawn in the browser, so what Next fetches on a click is the page's name and
 * the list of its script files. Left to itself Next fetches only the loading shape beforehand, asks
 * for the page on the click and forgets it at once: each press, back to a page seen a moment ago too,
 * waited for the server first. `prefetch` fetches it whole and keeps it for five minutes
 * (`staleTimes.static`; the page's figures are never part of it, they are read by its own hooks).
 */
export function AheadLink(props: ComponentProps<typeof Link>) {
  const [ahead, setAhead] = useState(false);
  const near = useReadAhead(() => setAhead(true))("");
  return <Link {...near} {...props} prefetch={ahead ? true : null} />;
}
