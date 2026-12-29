import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useOwnWords } from "@/lib/api/ownWords";
import { capitalised, counted, inSentence, ownWordsOf, withArticle } from "@/lib/ownWords";
import { putWords } from "@/lib/words/say";

import { ownWordsRead, renderClientPage, stillLoading } from "./harness";

afterEach(() => putWords(null));

describe("the forms of a business's own words (D-1334)", () => {
  it("gives the article an owner would say", () => {
    expect(["patient", "appointment", "user", "hour", "uncle"].map(withArticle)).toEqual([
      "a patient",
      "an appointment",
      "a user",
      "an hour",
      "an uncle",
    ]);
  });

  it("hears letters said one by one, as the server does", () => {
    const said = ["x-ray", "MRI scan", "OPD visit", "NRI guest", "MBBS student", "walk-in guest", "NEET student", "UPSC aspirant", "CA student"];
    expect(said.map(withArticle)).toEqual([
      "an x-ray",
      "an MRI scan",
      "an OPD visit",
      "an NRI guest",
      "an MBBS student",
      "a walk-in guest",
      "a NEET student",
      "a UPSC aspirant",
      "a CA student",
    ]);
  });

  it("keeps a capital of its own and lowers the rest", () => {
    expect([inSentence("  Site   Visit "), inSentence("OPD Visit")]).toEqual(["site visit", "OPD visit"]);
    expect(capitalised("site visits")).toBe("Site visits");
    expect([counted(1, 1, "patient", "patients"), counted("12", 12, "patient", "patients")]).toEqual(["1 patient", "12 patients"]);
  });

  it("reads the neutral words until the business's are known", () => {
    const words = ownWordsOf(undefined, false);
    expect([words.People, words.aPerson, words.Bookings, words.ready]).toEqual(["People", "a person", "Bookings", false]);
  });

  it("shows the owner's word as written in a Telugu console, and has no article there", () => {
    putWords({ said: {}, given: { patients: "పేషెంట్లు", "the people": "వాళ్ళు" } });
    expect(ownWordsOf({ people: "patients", person: "patient", owner_set: ["people"] }).people).toBe("patients");
    expect(ownWordsOf({ person: "patient" }).aPerson).toBe("patient");
    expect(ownWordsOf().people).toBe("వాళ్ళు");
  });
});

describe("useOwnWords", () => {
  beforeEach(() => window.localStorage.clear());

  function Probe() {
    const words = useOwnWords();
    return <p>{`${words.People} ${words.ready ? "read" : "waiting"}`}</p>;
  }

  it("opens under the words this browser last read", async () => {
    const page = await renderClientPage(<Probe />, {
      "GET /v1/own-words": ownWordsRead({ person: "patient", people: "patients" }),
    });
    await screen.findByText("Patients read");
    page.unmount();
    await renderClientPage(<Probe />, { "GET /v1/own-words": stillLoading() });
    expect(screen.queryByText("Patients read")).not.toBeNull();
  });
});
