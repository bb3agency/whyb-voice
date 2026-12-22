/**
 * Quotation marks and apostrophes as print sets them. The page files are typed with the ones
 * on a keyboard, and this turns them once, where the lists are built, so a heading, a card, a
 * table and a share picture all show the same mark.
 *
 * Text between backticks is code a developer copies, and a link's address is an address: both
 * stay as typed.
 */
const AS_TYPED = /`[^`]*`|\]\([^)\s]+\)/g;
const OPENS_AFTER = /[\s([{“‘]/;

export function typeset(text: string): string {
  const kept = [...text.matchAll(AS_TYPED)].map((match) => [match.index, match.index + match[0].length] as const);
  return text.replace(/["']/g, (mark, at: number) => {
    if (kept.some(([from, to]) => at >= from && at < to)) return mark;
    const opens = at === 0 || OPENS_AFTER.test(text[at - 1]!);
    if (mark === '"') return opens ? "“" : "”";
    return opens ? "‘" : "’";
  });
}

/** Every word a page shows, set; its addresses, keys and dates hold no quotation mark to turn. */
export function typesetPage<T>(value: T): T {
  if (typeof value === "string") return typeset(value) as T;
  if (Array.isArray(value)) return value.map(typesetPage) as T;
  if (value !== null && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, held]) => [key, typesetPage(held)])) as T;
  return value;
}
