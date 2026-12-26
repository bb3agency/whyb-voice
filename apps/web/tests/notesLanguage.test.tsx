import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { NotesLanguageRow } from "@/app/c/[slug]/settings/NotesLanguage";
import { LinkRows } from "@/components/console/linkRows";

import { expectNoA11yViolations } from "./a11y";
import { problem, renderClientPage, type Routes } from "./harness";
import { NOTES_LANGUAGE, OWNER_ME } from "./fixtures/sharedReads";

/**
 * THE LANGUAGE OF NOTES (D-1221), one row of Settings. It is English until the owner picks another,
 * says so while folded, and promises nothing about buttons, menus or transcripts.
 */

const PATH = "/v1/organization/notes-language";
const TELUGU = { ...NOTES_LANGUAGE, language: "te-IN" };

const show = (routes: Routes = {}) =>
  renderClientPage(
    <LinkRows heading="Calls" fold={<NotesLanguageRow />}>
      {null}
    </LinkRows>,
    { "/v1/me": OWNER_ME, [`GET ${PATH}`]: NOTES_LANGUAGE, [`PUT ${PATH}`]: TELUGU, ...routes },
  );
const open = async () => fireEvent.click(await screen.findByRole("button", { name: "Language of notes" }));

describe("the language of notes in Settings", () => {
  beforeEach(() => window.localStorage.clear());

  it("says English while folded, and what it covers once open", async () => {
    const { container } = await show();
    const row = await screen.findByRole("button", { name: "Language of notes" });
    await waitFor(() => expect(row.closest("section")?.textContent).toMatch(/^Language of notesEnglish/));
    await open();
    expect(await screen.findByText("Summaries and details from calls.")).toBeTruthy();
    expect(screen.getByText("The transcript stays as it was spoken.")).toBeTruthy();
    expect(screen.getAllByRole("radio").map((one) => one.textContent)).toEqual(["English", "Telugu", "Hindi"]);
    await expectNoA11yViolations(container, "the language of notes");
  });

  it("saves on the press, and says when calls follow", async () => {
    const { calls } = await show();
    await open();
    fireEvent.click(await screen.findByRole("radio", { name: "Telugu" }));
    expect(await screen.findByText("New calls use this now. The last 30 days follow.")).toBeTruthy();
    const sent = calls.filter((call) => call.method === "PUT");
    expect(sent.map((call) => call.body)).toEqual([JSON.stringify({ language: "te-IN" })]);
    expect(screen.getByRole("radio", { name: "Telugu" }).getAttribute("aria-checked")).toBe("true");
  });

  it("puts the choice back when the server refuses it", async () => {
    await show({ [`PUT ${PATH}`]: problem(422, { title: "Choose one of the languages in the list" }) });
    await open();
    fireEvent.click(await screen.findByRole("radio", { name: "Hindi" }));
    expect(await screen.findByText("Choose one of the languages in the list")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("radio", { name: "English" }).getAttribute("aria-checked")).toBe("true"));
  });

  it("shows it to somebody who may not change it, and says who may", async () => {
    await show({ "/v1/me": { ...OWNER_ME, role: "staff", permissions: ["org:read"] } });
    await open();
    expect(await screen.findByText("Only an account owner can change the language of notes.")).toBeTruthy();
    for (const one of screen.getAllByRole("radio")) expect(one.hasAttribute("disabled") || one.getAttribute("aria-disabled") === "true").toBe(true);
  });
});
