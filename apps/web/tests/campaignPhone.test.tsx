import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ContactResults } from "@/app/c/[slug]/campaigns/ContactResults";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";

import { FIXTURE_CAMPAIGN_ID, contactsFixture } from "./campaignFixtures";
import { renderClientPage } from "./harness";
import { OWNER_ME } from "./fixtures/sharedReads";

/**
 * The campaign screens on a phone: every control a thumb presses is 44 px on a touch screen
 * (`touch:` is `pointer: coarse`), and the people table keeps the name wide by putting each
 * person's status under them below `sm`. jsdom draws no CSS, so these read the classes that do.
 */

const PERSON = {
  id: "0192f0aa-7777-7000-8000-000000000001",
  name: "Sujatha Reddy",
  phone_e164: "+919876543201",
  outcome: "no_answer" as const,
  attempts: 1,
  last_attempt_at: "2026-11-16T05:00:00Z",
  next_attempt_at: null,
  will_retry: false,
  number_gone: false,
  call_id: "0192f0aa-8888-7000-8000-000000000001",
  goal_reached: null,
  goal_reason: null,
  business_outcome_label: null,
  included: true,
};

describe("the campaign screens on a phone", () => {
  it("gives each include box a thumb-sized label and puts the status under the person", async () => {
    await renderClientPage(
      <ContactResults slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} maxAttempts={3} nextTry={(at) => at} live={false} listId={undefined} onList={() => {}} canWrite refusal={undefined} />,
      {
        "/v1/me": OWNER_ME,
        [`/v1/campaigns/${FIXTURE_CAMPAIGN_ID}/contacts?limit=50&offset=0`]: contactsFixture({
          items: [PERSON],
          total: 1,
          everyone: 1,
          included: 1,
          counts: { ...contactsFixture().counts, no_answer: 1 },
        }),
      },
    );
    const box = await screen.findByRole("checkbox", { name: "Pick Sujatha Reddy" });
    expect(box.closest("label")?.className).toContain("touch:min-h-11");
    const all = screen.getByRole("checkbox", { name: "Pick everyone on this page" });
    expect(all.closest("label")?.className).toContain("touch:min-w-11");
    // The Status column is for wider screens; on a phone the person's cell carries it.
    expect(screen.getByRole("columnheader", { name: "Status" }).className).toMatch(/\bhidden\b.*\bsm:table-cell\b/);
    const [underPerson] = screen.getAllByText("No answer");
    expect(underPerson.closest("div.sm\\:hidden")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the call with Sujatha Reddy" }).className).toContain("touch:min-w-11");
  });

  it("says why a number that does not exist is not rung again", async () => {
    await renderClientPage(
      <ContactResults slug="acme" campaignId={FIXTURE_CAMPAIGN_ID} maxAttempts={3} nextTry={(at) => at} live={false} listId={undefined} onList={() => {}} canWrite refusal={undefined} />,
      {
        "/v1/me": OWNER_ME,
        [`/v1/campaigns/${FIXTURE_CAMPAIGN_ID}/contacts?limit=50&offset=0`]: contactsFixture({
          items: [{ ...PERSON, outcome: "failed" as const, number_gone: true }, { ...PERSON, id: "0192f0aa-7777-7000-8000-000000000002" }],
          total: 2,
          everyone: 2,
          included: 2,
        }),
      },
    );
    // One person of the two, shown once beside them and once under them on a phone.
    expect(await screen.findAllByText("Number not working")).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: /^What happened with/ })[0]!);
    expect(screen.getByText("This number does not exist. Check it.")).toBeTruthy();
  });

  it("makes a fold's coloured pill and Collapse all thumb-sized", async () => {
    await renderClientPage(
      <FoldGroup>
        <FoldSection title="What this campaign is for" tone="task">
          <p>Body</p>
        </FoldSection>
      </FoldGroup>,
      { "/v1/me": OWNER_ME },
    );
    expect((await screen.findByRole("button", { name: "What this campaign is for" })).className).toContain("touch:min-h-11");
    expect(screen.getByRole("button", { name: "Collapse all" }).className).toContain("touch:min-h-11");
  });

  // Name, status, (i) and arrow together need 323px: on 360 and 375px phones the arrow stood off the
  // side and the whole page scrolled sideways.
  it("keeps the arrow of an open row on the screen by leaving out the status its body shows", async () => {
    await renderClientPage(
      <FoldGroup rows>
        <FoldSection title="What it knows" tone="materials" aside="15 questions" info="What your agent knows.">
          <p>Body</p>
        </FoldSection>
      </FoldGroup>,
      { "/v1/me": OWNER_ME },
    );
    const row = await screen.findByRole("button", { name: "What it knows" });
    expect(screen.getByText("15 questions").className).not.toContain("max-sm:hidden");
    fireEvent.click(row);
    expect(screen.getByText("15 questions").className).toContain("max-sm:hidden");
  });
});
