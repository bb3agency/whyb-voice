/**
 * One credit lot, as the admin wallet screen reads it (D-547): what one purchase, grant or
 * migration created, with the two per-minute rates frozen onto it. A restatement moves a lot's
 * totals and never its rates, and calls spend the oldest lot first.
 *
 * Every figure is the server's exact decimal string, printed as it came. `source` is a plain
 * string on the wire: an unknown one still prints.
 */

import type { components } from "@/lib/api/schema";

export type CreditLot = components["schemas"]["CreditLotOut"];
