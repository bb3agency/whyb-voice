import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { IncomingCalls } from "@/app/c/[slug]/IncomingCalls";

import { problem, renderClientPage, type Routes } from "./harness";

const LINE = "0192f0aa-5555-7000-8000-000000000001";
const NUMBER = { id: "0192f0aa-6666-7000-8000-000000000001", e164: "+918000000010", answering: true };

/** The box is drawn from three reads: the account's numbers, who answers them, and today's counts. */
function routes(over: { answering?: boolean; numbers?: unknown[]; own?: unknown[]; today?: Routes[string]; forwarding?: Routes[string] } = {}): Routes {
  return {
    "/v1/forwarding": over.forwarding ?? {
      whyb_numbers: over.numbers ?? [{ ...NUMBER, answering: over.answering ?? true }],
      lines: over.own ?? [],
      max_lines: 5,
      concurrency_testable: false,
      testing_available: true,
    },
    "/v1/inbound-lines": { lines: [{ id: LINE, agent_id: "a1", agent_name: "Asha", numbers: [NUMBER] }] },
    "/v1/inbound-lines/today": over.today ?? { day: "2026-12-26", lines: [{ line_id: LINE, answered: 14, call_back: 2, missed: 3, waiting: 4 }] },
  };
}

describe("the box of incoming calls on the home page", () => {
  beforeEach(() => window.localStorage.clear());

  it("says the number people ring, who answers it and how today went", async () => {
    const { container } = await renderClientPage(<IncomingCalls slug="acme" />, routes());
    expect(await screen.findByRole("heading", { name: "Incoming calls" })).toBeTruthy();
    expect(await screen.findByText("Asha")).toBeTruthy();
    expect(await screen.findByText("14")).toBeTruthy();
    expect(container.textContent).toContain("Answering");
    expect(container.textContent).toMatch(/Today14Answered|TodayAnswered14/);
  });

  it("does not say it is answering when there is no credit to answer with", async () => {
    const { container } = await renderClientPage(<IncomingCalls slug="acme" noCredit />, routes());
    expect(await screen.findByText("Stopped: no credit")).toBeTruthy();
    await screen.findByText("Asha");
    expect(container.textContent).not.toContain("Answering");
    expect(container.textContent).not.toMatch(/Asha\s*answers/);
    expect(screen.getByRole("link", { name: "Add credit" }).getAttribute("href")).toBe("/c/acme/billing?tab=credits");
  });

  it("says nobody answers, and leads to where that is chosen", async () => {
    await renderClientPage(<IncomingCalls slug="acme" />, routes({ answering: false }));
    expect(await screen.findByText("Not answering")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Choose who answers/ }).getAttribute("href")).toBe("/c/acme/inbound");
  });

  it("tells the buttons of several numbers apart", async () => {
    const numbers = [NUMBER, { ...NUMBER, id: "n2", e164: "+918000000011" }].map((n) => ({ ...n, answering: false }));
    await renderClientPage(<IncomingCalls slug="acme" />, routes({ numbers }));
    await screen.findAllByRole("link", { name: /^Choose who answers/ });
    expect(screen.getAllByRole("button", { name: /^Copy the number/ }).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Copy the number: +91 80000 00010",
      "Copy the number: +91 80000 00011",
    ]);
    expect(screen.getAllByRole("link", { name: /^Choose who answers/ }).map((a) => a.textContent)).toEqual([
      "Choose who answers: +91 80000 00010",
      "Choose who answers: +91 80000 00011",
    ]);
  });

  it("offers to keep an old number until Not now, and keeps the rest of the box", async () => {
    await renderClientPage(<IncomingCalls slug="acme" />, routes());
    expect((await screen.findByRole("link", { name: "Connect my number" })).getAttribute("href")).toBe(
      "/c/acme/phone-number/existing-number",
    );
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByText("Already have a business number?")).toBeNull();
    expect(screen.getByRole("heading", { name: "Incoming calls" })).toBeTruthy();
  });

  it("names an own number that already comes here in place of the offer", async () => {
    const { container } = await renderClientPage(
      <IncomingCalls slug="acme" />,
      routes({ own: [{ id: "f1", e164: "+914000000111", status: "working" }] }),
    );
    await screen.findByText(/Calls to your own number/);
    expect(container.textContent).toContain("come here too.");
    expect(screen.queryByText("Already have a business number?")).toBeNull();
  });

  it("is not drawn before the business has a number, and never reads a failed count as none", async () => {
    const none = await renderClientPage(<IncomingCalls slug="acme" />, { "/v1/forwarding": routes({ numbers: [] })["/v1/forwarding"] });
    expect(none.container.textContent).toBe("");
    none.unmount();
    await renderClientPage(<IncomingCalls slug="acme" />, routes({ today: problem(503, { title: "Service unavailable" }) }));
    expect(await screen.findByText(/Today's incoming calls did not load/)).toBeTruthy();
    expect(screen.queryByText("Missed")).toBeNull();
  });
});
