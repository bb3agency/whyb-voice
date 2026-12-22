import { useSearchParams } from "next/navigation";

import { useClientRealm } from "@/lib/api/session";

/** What the go-live guide adds to a link out, so the page it opens can lead back to the guide. */
export const FROM_GO_LIVE = "from=go-live";

/** The page top's way back, for an owner the go-live guide sent here; undefined for anyone else. */
export function useBackToGoLive(): { href: string; label: string } | undefined {
  const { href, session } = useClientRealm();
  const from = useSearchParams().get("from");
  return from === "go-live" ? { href: href(`/c/${session.orgSlug}/go-live`), label: "Back to going live" } : undefined;
}
