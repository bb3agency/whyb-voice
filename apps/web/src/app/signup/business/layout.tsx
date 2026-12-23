import type { Metadata } from "next";
import type { ReactNode } from "react";

/** For a signed-in person only, so it is no page for a search engine. */
export const metadata: Metadata = {
  title: "Set up your business — WHYB Voice",
  robots: { index: false, follow: false },
};

// Metadata only: the page is a client component and cannot export it (see tests/a11y.ts).
export default function TitleLayout({ children }: { children: ReactNode }) {
  return children;
}
