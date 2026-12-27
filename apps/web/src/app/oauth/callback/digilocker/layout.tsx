import type { Metadata } from "next";
import type { ReactNode } from "react";

import "@/app/console.css";

export const metadata: Metadata = { title: "Back from DigiLocker — WHYB Voice" };

// Metadata only: the page is a client component and cannot export it (see tests/a11y.ts).
export default function TitleLayout({ children }: { children: ReactNode }) {
  return children;
}
