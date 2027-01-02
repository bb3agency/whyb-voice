import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ScriptHead } from "@/app/c/[slug]/campaigns/ScriptHead";
import type { CallScript } from "@/lib/api/script";
import type { HeardOpening } from "@/lib/api/scriptChecks";

const SCRIPT = { opening_line: "Hello, Asha here.", goal: "", faqs: [], objections: [], stages: [], steps: [] } as unknown as CallScript;
const head = (heard?: HeardOpening[]) =>
  render(<ScriptHead agent={null} script={SCRIPT} openings={["opening_line"]} heard={heard} noticesHref="/c/a/settings/call-notices" actions={null} />);

describe("the opening as a caller hears it", () => {
  it.each([
    [true, false, "Your AI notice is on, so it says it is an AI assistant."],
    [false, true, "Your recording notice is on, so it says the call is recorded."],
    [true, true, "Your notices are on, so it says it is an AI assistant and that the call is recorded."],
  ])("shows the spoken words and why they differ", (ai, recording, why) => {
    head([{ opening: "opening_line", words: "Hello, I am Asha, an AI assistant.", ai, recording }]);
    expect(screen.getByText("Hello, I am Asha, an AI assistant.")).toBeTruthy();
    expect(screen.queryByText("Hello, Asha here.")).toBeNull();
    expect(screen.getByText(why)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Notices" }).getAttribute("href")).toBe("/c/a/settings/call-notices");
  });

  it("shows the line as it was typed when nothing is added", () => {
    head([]);
    expect(screen.getByText("Hello, Asha here.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Notices" })).toBeNull();
  });
});
