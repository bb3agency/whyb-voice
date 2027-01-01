import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CampaignSettings, triesApart } from "@/app/c/[slug]/campaigns/CampaignSettings";
import { LaunchGate } from "@/app/c/[slug]/campaigns/LaunchGate";
import { CallsTogether, DayLine, TrySteps, WeekDots } from "@/app/c/[slug]/campaigns/CallingPictures";
import { FIXTURE_CAMPAIGN_ID, SLUG, TO_CONFIRM, detailRoutes, progressFixture } from "./campaignFixtures";
import { OWNER_ME } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";

/**
 * A campaign's Settings as its Progress page shows them (founder, 1 Jan 2027). FAILS IF: a tile's
 * words and its picture disagree, something the owner never wrote is shown as a gap, or the way to
 * change them leads nowhere.
 */
const show = (over: Parameters<typeof progressFixture>[0]) =>
  renderClientPage(
    <CampaignSettings slug={SLUG} campaignId={FIXTURE_CAMPAIGN_ID} progress={progressFixture(over)} />,
    { "/v1/me": OWNER_ME, ...detailRoutes() },
  );

describe("a campaign's settings", () => {
  it("say the hours, the tries and the calls at once, and who calls", async () => {
    await show({
      status: "paused",
      agent_name: "Varsha",
      purpose: null,
      goal: null,
      launched_at: "2026-11-15T18:00:00Z",
      concurrency: 10,
      effective_concurrency: 10,
      retry_policy: { max_attempts: 5, gaps_minutes: [1440, 1440, 1440, 1440], spread: true },
      calling_hours: { start: "09:00", end: "18:00" },
      skip_recent_days: 7,
    });
    expect(screen.getByText("9am to 6pm")).toBeTruthy();
    expect(screen.getByText("Every day, India time")).toBeTruthy();
    expect(screen.getByText("5 tries")).toBeTruthy();
    expect(screen.getByText("One a day, until they pick up")).toBeTruthy();
    expect(screen.getByText("Up to 10")).toBeTruthy();
    const who = within(screen.getByRole("region", { name: "Who calls" }));
    expect(who.getByText("Varsha")).toBeTruthy();
    expect(who.queryByText(/Why it calls|Goal|Not said/)).toBeNull();
    const skip = screen.getByRole("combobox", { name: "Skip people called recently" }) as HTMLSelectElement;
    expect(skip.selectedOptions[0]?.textContent).toBe("7 days");
    expect(screen.getByRole("button", { name: "Change these" })).toBeTruthy();
  });

  it("show what the owner wrote, and send a draft to its own steps", async () => {
    await show({ status: "draft", purpose: "Our Diwali offer", goal: "They book a visit" });
    const who = within(screen.getByRole("region", { name: "Who calls" }));
    expect(who.getByText("Our Diwali offer", { exact: false }).textContent).toBe("Why it calls: Our Diwali offer");
    expect(who.getByText("They book a visit", { exact: false }).textContent).toBe("Goal: They book a visit");
    expect(screen.getByRole("link", { name: "Change these" }).getAttribute("href")).toContain(`${FIXTURE_CAMPAIGN_ID}/edit`);
  });

  it.each([
    [true, "No answer, busy or a machine"],
    [false, "No answer or busy"],
  ])("say a machine is tried again only where it is hung up on (%s)", async (hangs_up_on_machines, words) => {
    await show({ status: "running", hangs_up_on_machines });
    expect(screen.getByText(words)).toBeTruthy();
  });

  it("do not say every day while there are holidays ahead", async () => {
    await show({ status: "running", holidays_ahead: ["2027-01-14"] });
    expect(screen.getByText("Every day but your holidays, India time")).toBeTruthy();
  });

  it("offer no change on an archived campaign", async () => {
    await show({ status: "completed", archived_at: "2026-12-01T00:00:00Z" });
    expect(screen.queryByText("Change these")).toBeNull();
  });
});

describe("the time between tries", () => {
  it.each([
    [{ max_attempts: 1, gaps_minutes: [] }, "Nobody is called again"],
    [{ max_attempts: 3, gaps_minutes: [30, 30] }, "30 min apart"],
    [{ max_attempts: 3, gaps_minutes: [30, 120] }, "30 min, then 2 hours apart"],
    [{ max_attempts: 2, gaps_minutes: [1440] }, "One a day, until they pick up"],
  ])("%j", (retry, words) => expect(triesApart(retry)).toBe(words));
});

describe("the pictures", () => {
  it("fill the line from the first minute to the last, and name no two times on one spot", () => {
    const { container } = render(<DayLine start="10:30" end="18:00" />);
    const filled = [...container.querySelectorAll<HTMLElement>("[data-calls]")];
    const hours = filled.reduce((sum, part) => sum + Number.parseFloat(part.style.width), 0) / 100;
    expect(hours).toBe(7.5);
    const at = [...container.querySelectorAll<HTMLElement>("span[style*=translateX]")].map((name) => Number.parseFloat(name.style.left)).sort((a, b) => a - b);
    expect(at.length).toBeGreaterThan(1);
    for (let i = 1; i < at.length; i += 1) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(17);
  });

  it("mark only the days it calls on", () => {
    const { container } = render(<WeekDots days={["mon", "wed"]} />);
    expect([...container.querySelectorAll("[data-on]")].map((day) => day.textContent)).toEqual(["M", "W"]);
  });

  it("end on the number of tries and of calls however many there are", () => {
    expect(render(<TrySteps tries={12} />).container.textContent).toBe("12345612");
    expect(render(<CallsTogether calls={25} />).container.textContent).toBe("+16");
    expect(render(<CallsTogether calls={10} />).container.querySelectorAll("svg")).toHaveLength(10);
  });
});

describe("before it can call, once it has started", () => {
  const gate = (over: Parameters<typeof progressFixture>[0]) => {
    const progress = progressFixture(over);
    return renderClientPage(
      <LaunchGate
        slug={SLUG}
        campaignId={FIXTURE_CAMPAIGN_ID}
        status={progress.status}
        check={{} as never}
        progress={{ data: progress } as never}
        launch={{} as never}
        canWrite
        writeReason={null}
        refusal={undefined}
        onAddPeople={() => undefined}
      />,
      { "/v1/me": OWNER_ME, ...detailRoutes() },
    );
  };

  it("says all is done while the answer stands and nothing holds it", async () => {
    await gate({ status: "running" });
    expect(screen.getByText("All checks done")).toBeTruthy();
    expect(screen.getByText("Confirmed by Asha, 10 Aug 2026")).toBeTruthy();
  });

  it("does not say so while something holds it, or the answer is asked for again", async () => {
    await gate({ status: "running", not_calling: [{ rule: "kyc_missing", reason: "Verify your business." }] });
    expect(screen.queryByText("All checks done")).toBeNull();
    expect(screen.getByText("Checked before it started")).toBeTruthy();
  });

  it("says a paused one is asked about once more when people were added since", async () => {
    await gate({ status: "paused", not_cold_calling: TO_CONFIRM });
    expect(screen.queryByText("All checks done")).toBeNull();
    expect(screen.getByText("You are asked once more when you resume it.")).toBeTruthy();
    expect(screen.queryByText("Not cold calling")).toBeNull();
  });
});
