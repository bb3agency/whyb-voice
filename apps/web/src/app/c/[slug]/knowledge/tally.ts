import type { BusinessProfile } from "@/lib/api/businessProfile";
import type { KbUpload } from "@/lib/api/kb";
import type { Place } from "@/lib/places";

import { uploadState } from "./uploadCopy";

/** Each part's element id, for a link from elsewhere to land on. */
export const ANCHORS = {
  pinned: "knows-pinned",
  business: "knows-business",
  offers: "knows-offers",
  facts: "knows-facts",
  files: "knows-files",
  links: "knows-links",
  notes: "knows-notes",
  scripts: "knows-scripts",
  staff: "knows-staff",
} as const;

export interface KnowledgeTally {
  total: number;
  pinned: number;
  business: number;
  facts: number;
  /** Files in use, and how many things were read out of them. */
  files: number;
  learned: number;
  links: number;
  notes: number;
}

/**
 * How many things the business details tell every agent: the parts `tenancy/business_profile.fact_lines`
 * writes, one line for the week.
 */
export function profileCount(profile: BusinessProfile | undefined): number {
  if (!profile) return 0;
  return (
    profile.services.length +
    profile.faqs.length +
    (profile.hours.length > 0 ? 1 : 0) +
    profile.branches.length +
    profile.staff.length +
    (profile.booking_rules?.trim() ? 1 : 0) +
    profile.facts.length
  );
}

/**
 * HOW MUCH THE AGENTS KNOW, counted where it came from. Only what reaches them counts: a file, link
 * or note that is waiting, refused or still being read is not known yet, and facts still on their way
 * are not either. A file counts the things read out of it (`UploadOut.facts_count`), which its own page
 * lists; a link counts once, as its agents read the page itself.
 */
export function knowledgeTally({
  pinned,
  facts,
  profile,
  files,
  links,
  notes,
}: {
  pinned: number;
  facts: number;
  profile: BusinessProfile | undefined;
  files: KbUpload[];
  links: KbUpload[];
  notes: number;
}): KnowledgeTally {
  const inUse = (u: KbUpload) => uploadState(u).tone === "ok";
  const usedFiles = files.filter(inUse);
  const learned = usedFiles.reduce((sum, u) => sum + u.facts_count, 0);
  const business = profileCount(profile);
  const usedLinks = links.filter(inUse).length;
  return {
    total: pinned + business + facts + learned + usedLinks + notes,
    pinned,
    business,
    facts,
    files: usedFiles.length,
    learned,
    links: usedLinks,
    notes,
  };
}

export interface TallyPart {
  anchor: string;
  label: string;
  count: number;
  place: Place;
}

/** The whole, in the four parts the page shows it in. They add up to `total`; an empty one is left out. */
export function tallyParts(tally: KnowledgeTally): TallyPart[] {
  const own = tally.pinned + tally.facts + tally.notes;
  const parts: TallyPart[] = [
    { anchor: ANCHORS.business, label: "Business details", count: tally.business, place: "garden" },
    // To the card that holds most of them, or the only one that holds any.
    {
      anchor: tally.facts > 0 ? ANCHORS.facts : tally.pinned > 0 ? ANCHORS.pinned : ANCHORS.notes,
      label: "Your own words",
      count: own,
      place: "evening",
    },
    { anchor: ANCHORS.files, label: "Files", count: tally.learned, place: "sea" },
    { anchor: ANCHORS.links, label: "Web pages", count: tally.links, place: "festival" },
  ];
  return parts.filter((part) => part.count > 0);
}
