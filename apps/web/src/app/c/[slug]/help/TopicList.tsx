"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { useClientRealm } from "@/lib/api/session";
import { HELP_PAGES } from "@/lib/helpPages";

/** The "How WHYB Voice works" pages as links, two columns where there is room. */
export function TopicList({ slug, except }: { slug: string; except?: string }) {
  const { href } = useClientRealm();
  return (
    // Each row draws the line above it, except the first of each column.
    <ul className="-my-3 grid grid-cols-1 gap-x-10 lg:grid-cols-2">
      {HELP_PAGES.filter((page) => page.id !== except).map((page) => (
        <li key={page.id} className="border-t border-line first:border-transparent lg:nth-2:border-transparent">
          <Link
            href={href(`/c/${slug}/help/${page.id}`)}
            // To the top, so two rows side by side start level when one line wraps.
            className="press group relative isolate flex h-full items-start gap-3 rounded-md py-3 before:pointer-events-none before:absolute before:-inset-x-3 before:inset-y-0 before:z-below before:rounded-md hover:before:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-body font-semibold text-ink">{page.title}</span>
              <span className="block text-meta text-ink-muted">{page.line}</span>
            </span>
            <ChevronRight aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ink-faint group-hover:text-ink" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
