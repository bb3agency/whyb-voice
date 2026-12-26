import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import PricingPage from "@/app/pricing/page";
import { openEveryInfo } from "./billingHub";
import { WhatCallsCost } from "@/app/c/[slug]/billing/WhatCallsCost";
import type { TierLabels } from "@/app/c/[slug]/billing/lots";
import { RoiCalculator } from "@/components/marketing/roiCalculator";

import { RATE_CARD, RATE_CARD_ROUTES } from "./fixtures/rateCard";
import { stubApi } from "./harness";

/**
 * EVERY PACK SELLS A MINUTE AT THE SAME PRICE (D-1182), so no surface may describe a rate that
 * falls: a price "from" or "down to" advertises a discount no pack grants.
 */
const LABELS: TierLabels = { clear: "Clear", studio: "Studio" };

const FALLING = /\bdown to\b|coming down|comes down|\bfrom ₹|lowest rate|best rate|cheaper pack|deepest pack/i;

describe("one price of a minute, whatever the pack", () => {
  it("promises a signed-in client no pack discount", () => {
    const { container } = render(<WhatCallsCost card={RATE_CARD} labels={LABELS} />);
    openEveryInfo(container);
    expect(container.textContent).not.toMatch(FALLING);
  });

  it("promises none in the calculator, and asks for no pack", () => {
    const { container } = render(<RoiCalculator rateCard={RATE_CARD} />);
    expect(container.textContent).not.toMatch(FALLING);
    expect(container.textContent).not.toMatch(/₹[\d,]+ pack/);
  });

  it("promises none on /pricing", async () => {
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await PricingPage());
    expect(container.textContent).not.toMatch(FALLING);
  });
});
