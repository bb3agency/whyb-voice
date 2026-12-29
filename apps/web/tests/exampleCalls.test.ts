import { describe, expect, it } from "vitest";

import {
  CLINIC_IN_TELUGU,
  PROPERTY_IN_TELUGU,
  RESTAURANT_IN_ENGLISH,
  TELUGU_THEN_HINDI,
} from "@/components/marketing/home/mockups/exampleCalls";

/** The calls the pages write out are picked from the founder's file by the kind of business. */
describe("the example calls the public pages write out", () => {
  it.each([
    ["the property office's", PROPERTY_IN_TELUGU, "te"],
    ["the clinic's", CLINIC_IN_TELUGU, "te"],
    ["the restaurant's", RESTAURANT_IN_ENGLISH, "en"],
  ] as const)("%s is a whole call in one language, from the caller's question", (_, turns, lang) => {
    expect(turns.map(({ who }) => who)).toEqual(["Caller", "Agent", "Caller"]);
    expect(new Set(turns.map((turn) => turn.lang))).toEqual(new Set([lang]));
  });

  it("the Telugu page's follows the caller from Telugu into Hindi", () => {
    expect(TELUGU_THEN_HINDI.map(({ who, lang }) => `${who} ${lang}`)).toEqual(["Agent te", "Caller hi", "Agent hi"]);
  });
});
