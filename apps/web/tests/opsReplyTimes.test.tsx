import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { ADMIN_ME_PATH, type AdminMe } from "@/app/admin/access";
import ReplyTimesPage from "@/app/admin/ops/reply-times/page";
import { REPLY_TIMES_PATH } from "@/lib/api/replyTimes";

import { SLOW_CALL_ID, figures, firstWord, replyTimeReport } from "./fixtures/replyTimes";
import { problem, renderAdminPage, type Routes } from "./harness";
import { askedFor } from "./fixtures/dates";

const OPERATOR: AdminMe = {
  realm: "admin",
  user_id: "0192f0aa-7777-7000-8000-00000000ad09",
  role: "superadmin",
  permissions: ["org:read", "ops:manage"],
};

const WINDOW_PATH = (days: number) => `${REPLY_TIMES_PATH}?${askedFor(days)}`;

function routes(over: Routes = {}): Routes {
  return { [ADMIN_ME_PATH]: OPERATOR, [WINDOW_PATH(7)]: replyTimeReport(), ...over };
}

function rowOf(table: HTMLElement, text: string): string[] {
  const row = within(table)
    .getAllByRole("row")
    .filter((candidate) => within(candidate).queryAllByRole("cell").length > 0)
    .find((candidate) => (candidate.textContent ?? "").includes(text));
  expect(row).toBeDefined();
  return within(row as HTMLElement)
    .getAllByRole("cell")
    .map((cell) => cell.textContent ?? "");
}

/** Every part is a row, folded until it is pressed. */
async function openPart(name: string): Promise<HTMLElement> {
  const row = await screen.findByRole("button", { name });
  expect(row.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(row);
  return row;
}

/** What the folded row says beside its name. */
function rowText(name: string): string {
  return screen.getByRole("button", { name }).closest("[data-fold-row] > div")?.textContent ?? "";
}

// A row remembers being open; each test starts on a page nobody has touched.
beforeEach(() => window.localStorage.clear());

describe("the voice response time report", () => {
  it("says on each folded row what is in it", async () => {
    renderAdminPage(<ReplyTimesPage />, routes());
    await screen.findByRole("button", { name: "By client" });
    expect(screen.queryByRole("table")).toBeNull();
    expect(rowText("By client")).toContain("3 slow calls");
    expect(rowText("Slowest calls")).toMatch(/\d s, \d+ \w+/);
    expect(rowText("Where the wait goes")).toMatch(/Mostly .+, \d\.\d s/);
    expect(rowText("By call setting")).toContain("2 settings");
    expect(rowText("More figures")).toContain("10 of 14 calls timed");
  });


  it("leads with calls over the console target and the server's own figures", async () => {
    const { container } = renderAdminPage(<ReplyTimesPage />, routes());

    await openPart("More figures");
    expect(container.textContent).toContain("Calls over target3 of 10");
    expect(container.textContent).toContain("Target 1.6 s");
    expect(container.textContent).toContain("Target 2.2 s");
    // Seconds with one decimal, as a caller feels a wait; never recomputed.
    expect(container.textContent).toContain("1.3 s");
    expect(container.textContent).toContain("2.5 s");
  });

  it("shows the first word and the cold starts apart from the turns", async () => {
    const { container } = renderAdminPage(
      <ReplyTimesPage />,
      routes({ [WINDOW_PATH(7)]: replyTimeReport({ first_word: firstWord() }) }),
    );

    await screen.findByRole("heading", { name: "First word" });
    expect(container.textContent).toContain("1.2 s");
    expect(container.textContent).toContain("Slow 2.0 s · 12 calls");
    expect(container.textContent).toContain("Our own server 310 ms · Getting ready 45 ms");
    expect(container.textContent).toContain("No agent was ready · longest 14 s");
  });

  it("leaves out of the first word what was not timed", async () => {
    const { container } = renderAdminPage(
      <ReplyTimesPage />,
      routes({
        [WINDOW_PATH(7)]: replyTimeReport({
          by_client: [],
          first_word: { ...firstWord(), session_ms: null, ready_ms: null, connect_worst_s: null, openings_made_ahead: 0 },
        }),
      }),
    );
    await screen.findByRole("heading", { name: "First word" });
    expect(container.textContent).not.toContain("Our own server");
    expect(container.textContent).not.toContain("0 openings");
    // A breakdown nothing was timed in says so, rather than standing as a table's head alone.
    expect(screen.queryByRole("table", { name: "Reply times by client" })).toBeNull();
    expect(screen.getByText("No timed calls in this window.")).toBeTruthy();
  });

  it("shows the first word of calls nobody answered a turn of", async () => {
    const { container } = renderAdminPage(
      <ReplyTimesPage />,
      routes({
        [WINDOW_PATH(7)]: replyTimeReport({
          empty_reason: "not_reported",
          first_word: firstWord({ cold_starts: 0, cold_start_worst_s: null }),
        }),
      }),
    );

    await screen.findByRole("heading", { name: "First word" });
    expect(container.textContent).toContain("An agent was ready for every call");
  });

  it("leaves the first word out when no call timed it", async () => {
    renderAdminPage(<ReplyTimesPage />, routes());

    await screen.findByRole("button", { name: "By client" });
    expect(screen.queryByRole("heading", { name: "First word" })).toBeNull();
  });

  it("opens the part a link names", async () => {
    renderAdminPage(<ReplyTimesPage />, routes());

    const day = await screen.findByRole("button", { name: "By day" });
    expect(day.getAttribute("aria-expanded")).toBe("false");
    act(() => {
      window.location.hash = "reply-day";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(day.getAttribute("aria-expanded")).toBe("true");
    window.location.hash = "";
  });

  it("splits the figures by the settings each call ran on", async () => {
    renderAdminPage(<ReplyTimesPage />, routes());

    fireEvent.click(await screen.findByRole("button", { name: "By call setting" }));
    const table = await screen.findByRole("table", { name: "Reply times by call setting" });
    expect(table.textContent).toContain("How the agent knows the caller has finished");
    expect(table.textContent).toContain("Ear");
    expect(table.textContent).toContain("Facts known by heart");
    expect(table.textContent).toContain("Not recorded");
  });

  it("leads with the wait for an answer and keeps the first sound beside it (D-902)", async () => {
    const { container } = renderAdminPage(<ReplyTimesPage />, routes());

    await openPart("More figures");
    expect(container.textContent).toContain("Usual wait");
    expect(container.textContent).toContain("Usual first sound");
    expect(container.textContent).toContain("0.8 s");
    expect(container.textContent).not.toMatch(/no filler found/i);
  });

  it("splits each turn's wait by turn detection, overall and per agent", async () => {
    renderAdminPage(<ReplyTimesPage />, routes());

    fireEvent.click(await screen.findByRole("button", { name: "Where the wait goes" }));
    const modes = await screen.findByRole("table", { name: "Where the wait goes, by how the agent knows the caller has finished" });
    expect(rowOf(modes, "Ear").join(" ")).toContain("slow 2.2 s");
    fireEvent.click(screen.getByRole("radio", { name: "Inside the steps" }));
    const ear = rowOf(modes, "Ear");
    expect(ear).toContain("310 ms");
    expect(ear).toContain("-140 ms");
    // Off Ear there is no Ear check: a dash, never zero.
    const timer = rowOf(modes, "Silence");
    expect(timer).toContain("—");
    expect(timer).not.toContain("0 ms");

    const agents = screen.getByRole("table", { name: "Where the wait goes, by agent" });
    expect(agents.textContent).toContain("Anjali");
  });

  it("says why no turn was timed rather than showing an empty split", async () => {
    const { container } = renderAdminPage(
      <ReplyTimesPage />,
      routes({ [WINDOW_PATH(7)]: replyTimeReport({ split_by_turn_detection: [], split_by_agent: [] }) }),
    );

    await openPart("Where the wait goes");
    expect(container.textContent).toContain("No turns timed step by step in this window");
  });

  it("times the model's first word from the turn reaching the platform", async () => {
    renderAdminPage(<ReplyTimesPage />, routes());

    fireEvent.click(await screen.findByRole("button", { name: "How this is measured" }));
    await screen.findByText(/from the turn reaching\s+the voice platform/);
  });

  it("shows the providers' own timings only when our own call loop timed them", async () => {
    const timed = replyTimeReport({
      overall: figures({
        calls_provider_timed: 9,
        thinking_first_byte_typical_ms: 412,
        thinking_first_byte_slow_ms: null,
        speaking_first_byte_typical_ms: 186,
        hearing_processing_typical_ms: 74,
      }),
    });
    const { container: across } = renderAdminPage(<ReplyTimesPage />, routes({ [WINDOW_PATH(7)]: timed }));

    await openPart("More figures");
    expect(across.textContent).toContain("Model alone");
    expect(across.textContent).toContain("412 ms");
    expect(across.textContent).toContain("9 calls timed");
    // No slow figure below ten calls: it is left out, never a dash inside a sentence.
    expect(across.textContent).not.toContain("Slow —");
    expect(across.textContent).toContain("186 ms");
    expect(across.textContent).toContain("74 ms");
  });

  it("leaves the providers' own timings out on calls no provider timed", async () => {
    const { container: across } = renderAdminPage(<ReplyTimesPage />, routes());

    await openPart("More figures");
    expect(across.textContent).not.toContain("Model alone");
  });

  it("shows a withheld slow figure as a dash, never as zero", async () => {
    renderAdminPage(<ReplyTimesPage />, routes());

    await openPart("By client");
    const table = await screen.findByRole("table", { name: "Reply times by client" });
    const cells = rowOf(table, "Sri Dental");
    expect(cells).toContain("—");
    expect(cells).not.toContain("0 ms");
  });

  it("shows a few figures at a time, and every one of them by the choice above the tables", async () => {
    renderAdminPage(<ReplyTimesPage />, routes());
    await openPart("By client");
    const table = await screen.findByRole("table", { name: "Reply times by client" });
    const heads = () => within(table).getAllByRole("columnheader").map((head) => head.textContent);
    expect(heads()).toEqual(["Client", "Over target", "Calls", "Usual wait", "Slow wait"]);
    fireEvent.click(screen.getByRole("radio", { name: "Model, voice" }));
    expect(heads()).toEqual(["Client", "First sound", "Model's first word", "Model alone", "Voice alone"]);
    fireEvent.click(screen.getByRole("radio", { name: "Problems" }));
    expect(heads()).toEqual(["Client", "Replies over 5 s", "Model errors", "Knowledge lookups", "Calls"]);
  });

  it("says so when no call has an answer time yet", async () => {
    const { container } = renderAdminPage(
      <ReplyTimesPage />,
      routes({ [WINDOW_PATH(7)]: replyTimeReport({ overall: figures({ calls_answer_measured: 0, calls_over_target: 0 }) }) }),
    );
    await openPart("More figures");
    expect(container.textContent).toContain("No call has an answer time yet.");
    expect(container.textContent).not.toContain("0 of 0");
  });

  it("links a slow call to the client's own call screen through view-as", async () => {
    renderAdminPage(<ReplyTimesPage />, routes());

    await openPart("Slowest calls");
    const table = await screen.findByRole("table", { name: "Slowest calls" });
    const link = within(table).getAllByRole("link")[0];
    expect(decodeURIComponent(link.getAttribute("href") ?? "")).toContain(`/calls/${SLOW_CALL_ID}`);
    expect(table.textContent).toContain("A reply over 5 s");
    expect(table.textContent).toContain("2 model errors");
  });

  it("says why a window is empty, and which of the two reasons it is", async () => {
    const empty = replyTimeReport({
      empty_reason: "not_reported",
      overall: figures({ calls: 4, calls_measured: 0, answer_typical_ms: null }),
      by_client: [],
      by_agent: [],
      by_tier: [],
      by_day: [],
      by_setting: [],
      split_by_turn_detection: [],
      split_by_agent: [],
      worst_calls: [],
    });
    const { container } = renderAdminPage(<ReplyTimesPage />, routes({ [WINDOW_PATH(7)]: empty }));

    await screen.findByText(/sent no reply times/);
    expect(container.textContent).not.toContain("No calls connected");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("names a partial window and a cut agent list", async () => {
    const { container } = renderAdminPage(
      <ReplyTimesPage />,
      routes({ [WINDOW_PATH(7)]: replyTimeReport({ complete: false, agents_total: 80 }) }),
    );

    fireEvent.click(await screen.findByRole("button", { name: "By agent" }));
    await screen.findByRole("table", { name: "Reply times by agent" });
    expect(container.textContent).toContain("These figures cover only the most recent calls");
    expect(rowText("By agent")).toContain("80 agents");
    fireEvent.click(screen.getByRole("button", { name: "About by agent" }));
    expect(document.body.textContent).toContain("agents with the most calls over target, of 80");
  });

  it("asks the API for the window the control picks", async () => {
    const { calls } = renderAdminPage(
      <ReplyTimesPage />,
      routes({ [WINDOW_PATH(30)]: replyTimeReport({ window_days: 30 }) }),
    );

    await screen.findByRole("button", { name: "By client" });
    fireEvent.click(screen.getByRole("button", { name: /^Dates/ }));
    fireEvent.click(screen.getByRole("button", { name: "Last 30 days" }));
    await waitFor(() => {
      expect(calls.some((call) => call.path === WINDOW_PATH(30))).toBe(true);
    });
  });

  it("shows the refusal instead of an empty report when the read fails", async () => {
    const { container } = renderAdminPage(
      <ReplyTimesPage />,
      routes({
        [WINDOW_PATH(7)]: problem(503, {
          type: "urn:whyb:ops/unavailable",
          title: "Service unavailable",
          detail: "The report could not be assembled.",
        }),
      }),
    );

    await screen.findByText("The report could not be assembled.");
    expect(container.textContent).not.toContain("No calls connected");
  });
});
