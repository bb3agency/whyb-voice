import { type ReactNode } from "react";

import { Term } from "@/lib/glossary";
import { type Classification } from "@/lib/api/campaigns";

/**
 * THE FIXED VOCABULARIES this screen offers a client, and the styling of the cards that
 * offer them.
 *
 * Extracted from `page.tsx` (UX-DOCTRINE §6: extract by SUBJECT). One subject: the closed
 * sets — call category, weekday. The choice-card classes they are rendered with are shared
 * (`components/console/choiceCard.ts`).
 */

/**
 * The days of the week, in the server's own numbering (ISO: 1 = Monday).
 *
 * Not `Date.getDay()`'s numbering, which starts at Sunday = 0. One vocabulary from the
 * checkbox to the stored rule to the dispatch tick; a second one is an off-by-one that
 * dials on the wrong day, which on this product means calling strangers on a Sunday.
 */
export const WEEKDAYS: { value: number; label: string; short: string }[] = [
  { value: 1, label: "Monday", short: "Mon" },
  { value: 2, label: "Tuesday", short: "Tue" },
  { value: 3, label: "Wednesday", short: "Wed" },
  { value: 4, label: "Thursday", short: "Thu" },
  { value: 5, label: "Friday", short: "Fri" },
  { value: 6, label: "Saturday", short: "Sat" },
  { value: 7, label: "Sunday", short: "Sun" },
];

/**
 * What a campaign may be filed as. Transactional is not offered (D-773): a call is
 * transactional only within thirty minutes of the customer's own action, which a list
 * dialled over hours cannot be, and the launch gate refuses it.
 *
 * The series named in each hint is TRAI's expectation for that kind of call (direction of
 * 18 Jun 2024); no gate enforces it since D-692 and D-775.
 */
export const CLASSIFICATIONS: {
  value: Classification;
  label: string;
  hint: ReactNode;
}[] = [
  {
    value: "promotional",
    label: "Promotional",
    hint: (
      <>
        Offers and marketing. Expected from a <Term id="series140" /> number.
      </>
    ),
  },
  {
    value: "service",
    label: "Service",
    hint: (
      <>
        Reminders to your own customers. Expected from a <Term id="series160" /> number.
      </>
    ),
  },
];

/**
 * The classifications this account may pick. Promotional is hidden until WHYB Voice's
 * telemarketer registration is live (D-838, under D-692): a promotional list dials only
 * after a same-day national preference check that only a registered telemarketer can run,
 * and the server refuses to file one without it (`promotional_campaigns_unavailable`).
 * Hidden while the registration is still loading, so it never appears and then vanishes.
 * A draft already filed as promotional keeps it offered, so opening it does not change it.
 */
export function offeredClassifications(promotionalOpen: boolean, current?: Classification) {
  return CLASSIFICATIONS.filter(
    (option) => option.value !== "promotional" || promotionalOpen || current === "promotional",
  );
}
