"use client";

import { usePageMark } from "@/lib/pageMark";

/**
 * Marks the page as a campaign's own (or their list) for `places.css`: a lighter, larger name at the
 * top, and the line that leads back shown to the keyboard alone, because the menu's open row and the
 * agent's name under the title already lead where it does (founder, 26 Dec 2026).
 */
export function CampaignTop({ list = false }: { list?: boolean }) {
  return <span ref={usePageMark("data-campaign-top", list ? "list" : "one")} hidden />;
}
