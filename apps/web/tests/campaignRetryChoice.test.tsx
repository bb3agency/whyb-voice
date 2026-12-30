import { screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { RetryChoice } from "@/app/c/[slug]/campaigns/NewCampaignSteps";

import { renderClientPage } from "./harness";

const LIMITS = {
  retry_gap_choices: [30, 60],
  max_retry_attempts: 2,
};

it("shows the tries and gaps a campaign was saved with after our limits were lowered", async () => {
  const saved = { max_attempts: 3, gaps_minutes: [30, 1440] };
  await renderClientPage(<RetryChoice value={saved} onChange={() => undefined} />, {
    "/v1/campaigns/limits": LIMITS,
  });
  const second = await screen.findByLabelText<HTMLSelectElement>("Wait before try 3");
  // The limits have come in: the choices are the lowered ones, and the saved one beside them.
  await expect.poll(() => [...second.options].map((option) => option.text)).toEqual(["30 min", "1 hour", "1 day"]);
  expect(second.selectedOptions[0].text).toBe("1 day");
  expect(screen.getByLabelText<HTMLSelectElement>("Tries per person").value).toBe("3");
  const first = screen.getByLabelText<HTMLSelectElement>("Wait before try 2");
  expect([...first.options].map((option) => option.text)).toEqual(["30 min", "1 hour"]);
});
