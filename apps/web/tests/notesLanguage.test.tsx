import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { NotesLanguageCard } from "@/app/c/[slug]/settings/NotesLanguage";

import { expectNoA11yViolations } from "./a11y";
import { problem, renderClientPage, type Routes } from "./harness";
import { NOTES_LANGUAGE, OWNER_ME } from "./fixtures/sharedReads";

/**
 * THE LANGUAGE OF NOTES (D-1221), chosen on its own card of Settings. It is English until the owner
 * picks another, and it promises nothing about buttons, menus or transcripts.
 */

const PATH = "/v1/organization/notes-language";
const TELUGU = { ...NOTES_LANGUAGE, language: "te-IN" };

const show = (routes: Routes = {}) =>
  renderClientPage(
    <NotesLanguageCard />,
    { "/v1/me": OWNER_ME, [`GET ${PATH}`]: NOTES_LANGUAGE, [`PUT ${PATH}`]: TELUGU, ...routes },
  );

const radio = (name: string) => screen.getByRole<HTMLInputElement>("radio", { name });

describe("the language of notes in Settings", () => {
  it("shows every language with the one in use chosen, and what it covers", async () => {
    const { container } = await show();
    expect(await screen.findByText("Summaries and details from calls.")).toBeTruthy();
    expect(screen.getByText("The transcript stays as it was spoken.")).toBeTruthy();
    expect(screen.getAllByRole("radio").map((one) => one.closest("label")?.textContent)).toEqual(["English", "Telugu", "Hindi"]);
    expect(radio("English").checked).toBe(true);
    await expectNoA11yViolations(container, "the language of notes");
  });

  it("saves on the press, and says when calls follow", async () => {
    const { calls } = await show();
    fireEvent.click(await screen.findByRole("radio", { name: "Telugu" }));
    expect(await screen.findByText("New calls use this now. The last 30 days follow.")).toBeTruthy();
    const sent = calls.filter((call) => call.method === "PUT");
    expect(sent.map((call) => call.body)).toEqual([JSON.stringify({ language: "te-IN" })]);
    expect(radio("Telugu").checked).toBe(true);
  });

  it("keeps the keyboard's place while it saves, and passes over a press meanwhile", async () => {
    let answer: (reply: Response) => void = () => {};
    const { calls } = await show({ [`PUT ${PATH}`]: () => new Promise<Response>((done) => (answer = done)) });
    const telugu = await screen.findByRole<HTMLInputElement>("radio", { name: "Telugu" });
    telugu.focus();
    fireEvent.click(telugu);
    await waitFor(() => expect(telugu.closest("fieldset")?.getAttribute("aria-busy")).toBe("true"));
    fireEvent.click(radio("Hindi"));
    expect(document.activeElement).toBe(telugu);
    expect(telugu.disabled).toBe(false);
    answer(new Response(JSON.stringify(TELUGU), { status: 200, headers: { "Content-Type": "application/json" } }));
    await screen.findByText("New calls use this now. The last 30 days follow.");
    expect(calls.filter((call) => call.method === "PUT")).toHaveLength(1);
  });

  it("puts the choice back when the server refuses it", async () => {
    await show({ [`PUT ${PATH}`]: problem(422, { title: "Choose one of the languages in the list" }) });
    fireEvent.click(await screen.findByRole("radio", { name: "Hindi" }));
    expect(await screen.findByText("Choose one of the languages in the list")).toBeTruthy();
    await waitFor(() => expect(radio("English").checked).toBe(true));
  });

  it("shows it to somebody who may not change it, and says who may", async () => {
    await show({ "/v1/me": { ...OWNER_ME, role: "staff", permissions: ["org:read"] } });
    expect(await screen.findByText("Only an account owner can change the language of notes.")).toBeTruthy();
    for (const one of screen.getAllByRole("radio")) expect(one.hasAttribute("disabled") || one.getAttribute("aria-disabled") === "true").toBe(true);
  });
});
