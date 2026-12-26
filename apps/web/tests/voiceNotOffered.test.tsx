import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import PricingPage from "@/app/pricing/page";
import RoiPage from "@/app/roi/page";
import { LotsPanel } from "@/app/c/[slug]/billing/LotsPanel";
import type { TierLabels } from "@/app/c/[slug]/billing/lots";
import { RateCard } from "@/components/marketing/rateCard";
import { RoiCalculator } from "@/components/marketing/roiCalculator";
import { headlineVoice, minuteRate, type PublicRateCard } from "@/lib/api/rateCard";
import { formatINRExact } from "@/lib/numberDisplay";

import { RATE_CARD } from "./fixtures/rateCard";
import { stubApi } from "./harness";

/**
 * WHICH VOICE CANNOT BE BOUGHT IS THE SERVER'S ANSWER, AND IT FOLLOWS THE ENGINE.
 *
 * A rung whose minute is not attested is not offered (D-629), and which one that is depends
 * on what an operator recorded. The card carries `voice_not_offered` and its sentence, and
 * every surface must say whichever the server says — a hard-coded "Clear is not available"
 * would tell a buyer the one voice on sale cannot be chosen.
 */
const HELD_BACK_NOTICE =
  "Not open on your account yet. Credit you buy today keeps its rate, and moving an agent " +
  "onto it later costs nothing.";

const STUDIO_HELD_BACK: PublicRateCard = {
  ...RATE_CARD,
  voice_not_offered: "studio",
  voice_not_offered_notice: HELD_BACK_NOTICE,
};

const LABELS: TierLabels = { clear: "Clear", studio: "Studio" };

describe("a deployment where Studio is held back and Clear is sold", () => {
  it("headlines the voice that can be bought", () => {
    expect(headlineVoice(STUDIO_HELD_BACK)).toBe("clear");
    expect(headlineVoice(RATE_CARD)).toBe("studio");
  });

  it("tells a signed-in client which voice is held back, by its name", () => {
    const { container } = render(<LotsPanel lots={undefined} card={STUDIO_HELD_BACK} labels={LABELS} agentsHref="/c/acme/agents" />);
    fireEvent.click(screen.getByRole("button", { name: "About voices and their rates" }));
    const text = container.textContent ?? "";
    expect(text).toContain(`Studio — ${HELD_BACK_NOTICE}`);
    expect(text).not.toContain("the vendor that speaks this voice changed");
  });

  it("puts the notice on the Studio panel of the public rate card and not on Clear", () => {
    render(<RateCard card={STUDIO_HELD_BACK} />);
    const notices = screen.getAllByRole("status");
    expect(notices.map((n) => n.textContent)).toEqual([HELD_BACK_NOTICE]);
  });

  it("opens the public rate card on the voice the headline quotes, both ways round", () => {
    const CLEAR_HELD_BACK: PublicRateCard = {
      ...RATE_CARD,
      voice_not_offered: "clear",
      voice_not_offered_notice: HELD_BACK_NOTICE,
    };
    const cases: [PublicRateCard, RegExp][] = [
      [STUDIO_HELD_BACK, /^Clear voice/],
      [CLEAR_HELD_BACK, /^Studio voice/],
    ];
    for (const [card, opens] of cases) {
      const { unmount } = render(<RateCard card={card} />);
      expect((screen.getByRole("radio", { name: opens }) as HTMLInputElement).checked).toBe(true);
      unmount();
    }
  });

  it("captions Studio, not Clear, as unavailable in the ROI calculator", () => {
    const { container } = render(<RoiCalculator rateCard={STUDIO_HELD_BACK} />);
    const text = container.textContent ?? "";
    expect(text).toContain(HELD_BACK_NOTICE);
  });

  it("leads /pricing with the Clear rate", async () => {
    stubApi({ "/v1/public/rate-card": STUDIO_HELD_BACK });
    const { container } = render(await PricingPage());
    const heading = container.querySelector("h1")?.textContent ?? "";
    expect(heading).toBe(`${formatINRExact(minuteRate(STUDIO_HELD_BACK, "clear"))} a minute`);
  });
});

/**
 * The ROI calculator's working follows the card too: a deployment holding Studio back must not
 * quote Studio's figure, or tell a buyer the voice it sells is unavailable.
 */
describe("the ROI calculator's own words about which voice it prices", () => {
  const BOTH_OPEN: PublicRateCard = {
    ...RATE_CARD,
    voice_not_offered: null,
    voice_not_offered_notice: null,
  };

  it("prices each voice once in the picker, whatever pack a buyer has in mind", () => {
    for (const card of [STUDIO_HELD_BACK, BOTH_OPEN]) {
      const { container, unmount } = render(<RoiCalculator rateCard={card} />);
      const picker = Array.from(container.querySelectorAll("fieldset")).find((each) =>
        each.querySelector("legend")?.textContent?.startsWith("Which voice"),
      );
      expect(picker?.querySelector("legend")?.textContent).toBe("Which voice your agents use");
      for (const [name, voice] of [["Clear", "clear"], ["Studio", "studio"]] as const) {
        expect(picker?.textContent).toContain(`${name} voice, ${formatINRExact(minuteRate(card, voice))}/min`);
      }
      expect(container.textContent).not.toMatch(/₹[\d,]+ pack|list rate/i);
      unmount();
    }
  });

  it("says the held-back voice cannot be chosen, and only that one", () => {
    const { container } = render(<RoiCalculator rateCard={STUDIO_HELD_BACK} />);
    const text = container.textContent ?? "";
    expect(text).toContain("is what a minute on the Clear voice costs with every pack");
    expect(text).toContain("The Studio voice is");
    expect(text).toContain("which is why the comparison opens on the Clear voice");
    expect(text).not.toContain("opens on the Studio voice");
  });

  it("does not call a voice unavailable when the card holds none back", () => {
    const { container } = render(<RoiCalculator rateCard={BOTH_OPEN} />);
    expect(container.textContent ?? "").not.toContain("cannot be chosen at the moment");
  });

  it("names the voice that can be bought in the /roi console illustration", async () => {
    stubApi({ "/v1/public/rate-card": STUDIO_HELD_BACK });
    const { container } = render(await RoiPage());
    const text = container.textContent ?? "";
    expect(text).toContain("Clear voice (1,284.50 min)");
    expect(text).not.toContain("Studio voice (1,284.50 min)");
  });
});
