import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AnswerCards, ResultTiles, type Question } from "@/app/c/[slug]/campaigns/OutcomeCards";
import { standingOf, type Answer } from "@/lib/campaignAnswers";
import { PLACES } from "@/lib/places";

import { expectNoA11yViolations } from "./a11y";

/** What the people a campaign reached said, drawn from its own results: whatever it asks. */

const answers = (counts: Record<string, number>): Answer[] => Object.entries(counts).map(([label, count]) => ({ key: label, label, count }));
const question = (title: string, counts: Record<string, number>, over: Partial<Question> = {}): Question => ({
  key: title,
  title,
  answers: answers(counts),
  silent: { count: 0, words: "did not say" },
  about: "answer",
  ...over,
});
const card = (title: string) => screen.getByRole("region", { name: title });
const labels = (list: readonly Answer[]) => list.map(({ label }) => label);

describe("which answer leads", () => {
  it("is the most common one, and the others follow it, those nobody gave left out", () => {
    const standing = standingOf(answers({ Rent: 0, Buy: 2, Sell: 7, Lease: 3 }));
    expect(standing.said).toBe(12);
    expect(labels(standing.leading)).toEqual(["Sell"]);
    expect(labels(standing.others)).toEqual(["Lease", "Buy"]);
  });

  it("is two that share the top, in the order the business wrote them", () => {
    const standing = standingOf(answers({ Morning: 4, Noon: 1, Evening: 4 }));
    expect(labels(standing.leading)).toEqual(["Morning", "Evening"]);
    expect(labels(standing.others)).toEqual(["Noon"]);
  });

  it("is none where three or more are level, or where nobody answered", () => {
    expect(standingOf(answers({ Red: 1, Blue: 1, Green: 1 })).leading).toEqual([]);
    expect(labels(standingOf(answers({ Red: 1, Blue: 1, Green: 1 })).others)).toEqual(["Red", "Blue", "Green"]);
    expect(standingOf(answers({ Red: 0 }))).toEqual({ said: 0, leading: [], others: [] });
    expect(standingOf([])).toEqual({ said: 0, leading: [], others: [] });
  });
});

describe("a card for each question", () => {
  it("says the campaign's own question, its answers and their counts, in any language", () => {
    render(
      <AnswerCards
        questions={[
          question("ఏ పంట వేశారు?", { వరి: 1200, పత్తి: 340, మిర్చి: 60 }, { silent: { count: 15, words: "did not say" } }),
          question("Which course?", { "B.Tech (CSE)": 1 }),
        ]}
      />,
    );
    expect(card("ఏ పంట వేశారు?").textContent).toBe("ఏ పంట వేశారు?వరి1,200 of the 1,600 who saidపత్తి 340మిర్చి 6015 did not say");
    expect(card("Which course?").textContent).toBe("Which course?B.Tech (CSE)Only 1 person said");
  });

  it("draws no bar for one or two answers, which show no share of anything", () => {
    render(<AnswerCards questions={[question("Two said", { Yes: 1, No: 1 }), question("Three said", { Yes: 2, No: 1 })]} />);
    expect(card("Two said").querySelector("[style*='flex-grow']")).toBeNull();
    expect(card("Three said").querySelectorAll("[style*='flex-grow']")).toHaveLength(2);
  });

  it("says plainly that no answer leads, or that nobody has answered", () => {
    render(
      <AnswerCards
        questions={[
          question("Level", { A: 2, B: 2, C: 2 }),
          question("Silent", { A: 0, B: 0 }, { silent: { count: 9, words: "did not say" } }),
        ]}
      />,
    );
    expect(card("Level").textContent).toBe("LevelNo answer leadsA 2B 2C 2");
    expect(card("Silent").textContent).toBe("SilentNo answer yet9 did not say");
  });

  it("names a long list's most common answers and opens the rest", async () => {
    const towns = Object.fromEntries(Array.from({ length: 20 }, (_, at) => [`Town ${at + 1}`, 40 - at]));
    const { container } = render(<AnswerCards questions={[question("Which town?", towns)]} />);
    await expectNoA11yViolations(container, "answers of a campaign");
    const inside = within(card("Which town?"));
    expect(inside.getAllByRole("listitem")).toHaveLength(5);
    fireEvent.click(inside.getByRole("button", { name: "15 more" }));
    expect(inside.getAllByRole("listitem")).toHaveLength(19);
    expect(inside.getByText(/Town 20/)).toBeTruthy();
  });

  it("gives every one of many questions a colour, and no two neighbours the same", () => {
    const { container } = render(<AnswerCards questions={Array.from({ length: 15 }, (_, at) => question(`Question ${at + 1}`, { Yes: at + 1 }))} />);
    const colours = [...container.querySelectorAll("section[data-place]")].map((one) => one.getAttribute("data-place")!);
    expect(colours).toHaveLength(15);
    expect(colours.every((colour) => (PLACES as readonly string[]).includes(colour))).toBe(true);
    expect(colours.some((colour, at) => colour === colours[at + 1] || colour === colours[at + 2])).toBe(false);
  });
});

describe("what the calls came to", () => {
  const tiles = (tags: Record<string, number>) => render(<ResultTiles tags={tags} callsHref={(outcome) => `/c/acme/calls?outcome=${outcome}`} />);

  it("puts what waits on somebody first, with the way to those calls", async () => {
    const { container } = tiles({ hung_up_early: 8, answered: 6, call_back_booked: 1, needs_you: 7, missed: 0 });
    expect(screen.getAllByRole("listitem").map((one) => one.textContent)).toEqual([
      "7Need youSee the calls",
      "1Call-backSee the calls",
      "8Hung up early36% of people",
      "6Answered27% of people",
    ]);
    expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/c/acme/calls?outcome=needs_you",
      "/c/acme/calls?outcome=call_back_booked",
    ]);
    await expectNoA11yViolations(container, "results of a campaign's calls");
  });

  it("names a result it does not know, and counts it like the others", () => {
    tiles({ asked_for_price_list: 3, answered: 1 });
    expect(screen.getAllByRole("listitem")[0]!.textContent).toMatch(/^3Asked for price list75% of people$/);
  });
});
