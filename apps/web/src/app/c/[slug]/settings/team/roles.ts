import type { MemberRole } from "@/lib/api/members";
import type { OwnWords } from "@/lib/ownWords";

/**
 * The roles this console offers, in the order the picker lists them. One spelling, read
 * by the screen, the copilot declaration and every row's dropdown.
 */
export const ROLES: MemberRole[] = ["owner", "staff"];

/** One short line per role, under its name. The people are in the business's own word, as in its menu. */
export function roleLine(role: MemberRole, own: OwnWords): string {
  return role === "owner" ? "Everything, including billing and the team." : `${own.People}, calls and agents.`;
}

/** What a role opens, part by part. An owner has them all. */
export function roleReach(role: MemberRole, own: OwnWords): { part: string; may: boolean }[] {
  const all = role === "owner";
  return [
    ...[own.People, "Calls", "Agents"].map((part) => ({ part, may: true })),
    ...["Billing", "Campaigns", "Team", "Exports"].map((part) => ({ part, may: all })),
  ];
}
