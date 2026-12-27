import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountWords } from "@/app/c/[slug]/AccountWords";
import { AppLanguageRow } from "@/app/c/[slug]/settings/AppLanguage";
import { LinkRows } from "@/components/console/linkRows";
import { ProblemNotice } from "@/components/notice";
import { ApiProblem } from "@/lib/api/client";
import { formatCallCap } from "@/components/ui";
import { shortWhen } from "@/lib/shortWhen";
import { keptWords, keepWords } from "@/lib/words/kept";
import { putWords, say, sayCount, sayGiven, sayWith, type Words } from "@/lib/words/say";
import * as telugu from "@/lib/words/telugu";

import { expectNoA11yViolations } from "./a11y";
import { problem, renderClientPage, type Routes } from "./harness";
import { OWNER_ME } from "./fixtures/sharedReads";

/**
 * The app in Telugu: nobody sees it unasked, English goes on with nothing fetched, and an account
 * that chose it never meets a blank or a half of each.
 */

const PATH = "/v1/organization/app-language";
const reading = (app_language: "en-IN" | "te-IN" | null) => ({
  ...OWNER_ME,
  organization: { ...OWNER_ME.organization!, app_language },
});
const Said = () => <p>{say("Try again")}</p>;
const show = (routes: Routes) =>
  renderClientPage(
    <AccountWords waiting={<p>waiting</p>}>
      <Said />
    </AccountWords>,
    routes,
  );

let words: Words;
beforeEach(async () => {
  window.localStorage.clear();
  words = await telugu.loadTelugu();
});
afterEach(() => {
  vi.restoreAllMocks();
  act(() => putWords(null));
});

describe("the words an account reads", () => {
  it.each([null, "en-IN"] as const)("are English for an account that reads %s, with nothing fetched", async (language) => {
    const asked = vi.spyOn(telugu, "loadTelugu");
    await show({ "/v1/me": reading(language) });
    expect(await screen.findByText("Try again")).toBeTruthy();
    expect(asked).not.toHaveBeenCalled();
    expect(document.documentElement.lang).toBe("en");
    expect(keptWords("acme")).toBe(false);
  });

  it("are Telugu once the account says so, and the browser is told", async () => {
    await show({ "/v1/me": reading("te-IN") });
    expect(await screen.findByText("మళ్ళీ try చెయ్యండి")).toBeTruthy();
    expect(screen.queryByText("Try again")).toBeNull();
  });

  it("wait for the file rather than begin in English, for a browser that showed them before", async () => {
    vi.spyOn(telugu, "teluguHeld").mockReturnValue(null);
    let arrive: (it: Words) => void = () => {};
    vi.spyOn(telugu, "loadTelugu").mockReturnValue(new Promise((done) => (arrive = done)));
    keepWords("acme", true);
    await show({ "/v1/me": reading("te-IN") });
    expect(await screen.findByText("waiting")).toBeTruthy();
    expect(screen.queryByText("Try again")).toBeNull();
    await act(async () => arrive(words));
    expect(await screen.findByText("మళ్ళీ try చెయ్యండి")).toBeTruthy();
  });

  it("stay English when their file does not arrive, and the console opens all the same", async () => {
    vi.spyOn(telugu, "teluguHeld").mockReturnValue(null);
    vi.spyOn(telugu, "loadTelugu").mockRejectedValue(new Error("no such file"));
    await show({ "/v1/me": reading("te-IN") });
    expect(await screen.findByText("Try again")).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
  });
});

describe("a sentence in Telugu", () => {
  beforeEach(() => putWords(words));

  it("has the figure as it is, and its one and its many", () => {
    expect(say("{score}% set up", { score: 80 })).toBe("80% set up అయింది");
    const left = (n: number) => sayCount(n, "{n} day left", "{n} days left", { n });
    expect(left(1)).toBe("ఇంకా 1 రోజు");
    expect(left(3)).toBe("ఇంకా 3 రోజులు");
    expect(left(0)).toBe("ఇంకా 0 రోజులు");
    expect(formatCallCap(120)).toBe("2 minutes");
  });

  it("puts what is drawn inside it where Telugu wants it", () => {
    render(<p>{sayWith("Email me when credit falls below {line}", { line: <b>₹500</b> })}</p>);
    expect(screen.getByText("₹500").tagName).toBe("B");
    expect(screen.getByText("₹500").parentElement?.textContent).toBe("Credit ₹500 కంటే తగ్గితే నాకు email చెయ్యండి");
  });

  it("is English where there is no Telugu, never blank", () => {
    putWords({ said: {}, given: {} });
    expect(say("Try again")).toBe("Try again");
    expect(sayCount(2, "{n} call", "{n} calls", { n: 2 })).toBe("2 calls");
  });

  it("knows the server's sentence whoever and whatever it is about, and leaves other words alone", () => {
    expect(sayGiven("Ravi was not called")).toBe("Ravi కి call వెళ్ళలేదు");
    expect(sayGiven("Campaign “Diwali offer” did not start")).toBe("“Diwali offer” campaign start అవ్వలేదు");
    expect(sayGiven("Below ₹200. Top up before your calls stop.")).toBe("₹200 కంటే తగ్గింది. Calls ఆగక ముందే top up చెయ్యండి.");
    expect(sayGiven("Wants 20 kg of green chilli")).toBe("Wants 20 kg of green chilli");
    expect(sayGiven(null)).toBeNull();
  });

  it("says yesterday, and leaves a date and an hour as they are", () => {
    const now = new Date("2026-12-27T10:00:00+05:30");
    expect(shortWhen("2026-12-26T10:00:00+05:30", now)).toBe("నిన్న");
    expect(shortWhen("2026-12-20T10:00:00+05:30", now)).toBe("20 Dec");
  });

  it("carries the link in a refusal, and says the refusal once", () => {
    const error = new ApiProblem(500, {
      kind: "internal",
      type: "x",
      title: "Something went wrong at our end",
      detail: "Something went wrong at our end. Our team has been told about it.",
      remediation: "Try again in a moment. If it keeps happening, contact us.",
      retryable: true,
    });
    const { container } = render(<ProblemNotice error={error} what={say("Your calls did not load.")} onRetry={() => {}} />);
    expect(screen.getByText("మీ calls load కాలేదు.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "మాకు రాయండి" }).getAttribute("href")).toMatch(/^mailto:/);
    expect(container.textContent).not.toMatch(/did not load|went wrong|happening/);
  });
});

describe("the choice in Settings", () => {
  const row = (routes: Routes) =>
    renderClientPage(<LinkRows heading="Account" fold={<AppLanguageRow />}>{null}</LinkRows>, routes);

  it("is not there while the account has none, and nothing is asked for", async () => {
    const { calls } = await row({ "/v1/me": reading(null) });
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: "App language" })).toBeNull();
    expect(calls.map((call) => call.path).filter((path) => path.startsWith(PATH))).toEqual([]);
  });

  it("offers each language in its own letters, and saves on the press", async () => {
    const { calls, container } = await row({ "/v1/me": reading("en-IN"), [`PUT ${PATH}`]: { language: "te-IN" } });
    fireEvent.click(await screen.findByRole("button", { name: "App language" }));
    expect((await screen.findAllByRole("radio")).map((one) => one.textContent)).toEqual(["English", "తెలుగు"]);
    await expectNoA11yViolations(container, "the language of the app");
    fireEvent.click(screen.getByRole("radio", { name: "తెలుగు" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "తెలుగు" }).getAttribute("aria-checked")).toBe("true"));
    expect(calls.filter((call) => call.method === "PUT").map((call) => call.body)).toEqual([JSON.stringify({ language: "te-IN" })]);
  });

  it("puts the choice back when the server refuses it", async () => {
    await row({ "/v1/me": reading("en-IN"), [`PUT ${PATH}`]: problem(422, { title: "This is not open yet" }) });
    fireEvent.click(await screen.findByRole("button", { name: "App language" }));
    fireEvent.click(await screen.findByRole("radio", { name: "తెలుగు" }));
    expect(await screen.findByText("This is not open yet")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("radio", { name: "English" }).getAttribute("aria-checked")).toBe("true"));
  });
});
