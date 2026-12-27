import type { Metadata } from "next";
import { headers } from "next/headers";

import { API_BASE } from "@/lib/api/client";
import { earlyScript } from "@/lib/api/earlyScript";

import "@/app/console.css";

/**
 * THE CLIENT CONSOLE IS AN INSTALLABLE APP (D-1054). Its pages, and only its pages, name the
 * web app manifest, so "Add to Home Screen" from the console installs a standalone app that
 * opens at `/c`. On iPhone and iPad that is what makes phone alerts possible at all: Safari
 * gives Web Push only to a Home Screen web app (iOS 16.4+, webkit.org/blog/13878). The public
 * site names no manifest, so installing it from a marketing page is not offered.
 *
 * A server layout: the realm's shell is `[slug]/layout.tsx`.
 */
export const metadata: Metadata = {
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "WHYB Voice", statusBarStyle: "default" },
};

export default async function ClientConsoleLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <>
      <script
        nonce={nonce}
        // Browsers hide a nonce from the DOM after load, so hydration would report a mismatch.
        suppressHydrationWarning
        // Our own text and our own constants; nothing a person or the API wrote.
        dangerouslySetInnerHTML={{ __html: earlyScript(API_BASE) }}
      />
      {children}
    </>
  );
}
