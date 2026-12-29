import heroCalls from "./heroCalls.json";

/**
 * The site's example calls, for the pages that show one written out. The lines are the founder's
 * (`heroCalls.json`). Each picture names its trade in what is said, so a page shows one that suits it
 * and none is the site's own.
 */

/** `heard`: a run of words, counted from 0 and both ends included, that puts a detail on the lead. */
export type SpokenLine = {
  readonly who: "Agent" | "Caller";
  readonly lang: string;
  readonly says: string;
  readonly en?: string;
  readonly heard?: readonly { readonly from: number; readonly to: number; readonly value: string }[];
};

export type ExampleCall = {
  readonly trade: string;
  readonly example: string;
  readonly label: string;
  readonly turns: readonly SpokenLine[];
};

const linesOf = (turns: unknown) => turns as readonly SpokenLine[];

/** One for each kind of business, in the order the home page plays them. */
export const EXAMPLE_CALLS: readonly ExampleCall[] = heroCalls.calls.map((call) => ({ ...call, turns: linesOf(call.turns) }));

const turnsOf = (trade: string) => EXAMPLE_CALLS.find((call) => call.trade === trade)?.turns ?? [];

/** Written out, a call starts where the caller speaks: its greeting is said on every one. */
export const CLINIC_IN_TELUGU = linesOf(heroCalls.clinic_in_telugu);
export const PROPERTY_IN_TELUGU = turnsOf("Property").slice(1);
export const RESTAURANT_IN_ENGLISH = turnsOf("Restaurant").slice(1);

/** A clinic's agent opens in Telugu; the caller speaks Hindi, and it answers in Hindi. */
export const TELUGU_THEN_HINDI = [...turnsOf("Property").slice(0, 1), ...turnsOf("Clinic").slice(1, 3)];
