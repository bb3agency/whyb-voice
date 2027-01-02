import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { READ_FILE_REQUEST } from "@/app/c/[slug]/knowledge/TeachBox";
import KnowledgePage from "@/app/c/[slug]/knowledge/page";
import { ToastProvider } from "@/components/arc/toast";
import { MAKE_TEST_REQUEST, MakeCallTest } from "@/components/improvement/MakeCallTest";
import { SavedTests } from "@/components/improvement/SavedTests";
import { TryChat } from "@/components/improvement/TryChat";
import { STAYED_QUIET } from "@/components/rehearse/rehearseModel";
import type { Me } from "@/lib/api/client";
import { useAssistantRequests, type AssistantRequest } from "@/lib/copilot/launcher";
import { useCopilotSurfaceHolder } from "@/lib/copilot/registry";
import { hasOpenDrafts } from "@/lib/useUnsavedGuard";

import { businessProfileFixture } from "./businessProfileFixture";
import { noContent, problem, renderClientPage, stillLoading, type Routes } from "./harness";
import { SCRIPT_COUNTS, teachingOpen } from "./rows";

teachingOpen();

/** The teach box is the teach card's "Type or say it" way (D-968). */
async function chooseSomethingElse() {
  fireEvent.click(await screen.findByRole("radio", { name: "Type or say it" }));
}

/**
 * The teach box and the improvement loop (founder decisions 9 and 11). Each test names the
 * failure it guards: an owner's words saved without review, a
 * voice note sorted before its words are checked, and
 * a test from a call that copies more than the caller's redacted lines.
 */

const ME: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["agents:read", "agents:write", "calls:read", "kb:write", "org:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

const AGENTS = [
  { id: "agent-1", name: "Front desk", status: "live", direction: "inbound", language_primary: "te-IN", extraction_fields: [] },
  { id: "agent-2", name: "Orders", status: "live", direction: "outbound", language_primary: "te-IN", extraction_fields: [] },
];

function teaching(over: Record<string, unknown> = {}) {
  return {
    id: "teach-1",
    status: "ready",
    input_kind: "text",
    words: "Chilli powder is 120 rupees. Never promise same-day delivery.",
    items: [
      { kind: "fact", text: "Chilli powder is 120 rupees.", pinned: false },
      { kind: "fact", text: "Never promise same-day delivery.", pinned: false },
    ],
    agent_id: null,
    gap_id: null,
    note: null,
    error_code: null,
    created_at: "2026-10-10T10:00:00Z",
    ...over,
  };
}

async function renderKnowledge(over: Routes = {}) {
  return await renderClientPage(<KnowledgePage />, {
    "/v1/me": ME,
    "/v1/agents": AGENTS,
    "/v1/kb/notes": { notes: [] },
    "/v1/kb/uploads": [],
    ...SCRIPT_COUNTS,
    "/v1/kb/staff-curation": { staff_may_curate_knowledge: false },
    "/v1/kb/knows": { facts: [], facts_state: "none", items: [], pinned_not_yet_on: [] },
    "/v1/teach/questions": { items: [], open_count: 0 },
    "/v1/kb/teach/open": { teaching: null },
    "/v1/business-profile": businessProfileFixture({ services: [], faqs: [] }),
    ...over,
  });
}

describe("the teach box", () => {
  it("shows what Pip found as facts for review and saves them, with no agent to choose", async () => {
    const { calls } = await renderKnowledge({
      "/v1/kb/teach/open": { teaching: teaching() },
      "POST /v1/kb/teach/teach-1/save": { facts_added: 2 },
    });

    const list = await screen.findByRole("list", { name: "Check what we found" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    // Nothing taught goes into an agent's script (D-1017): no rule, no agent to pick.
    expect(within(rows[1]!).queryByRole("button", { name: "It's a rule" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save 2 facts" }));

    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.path === "/v1/kb/teach/teach-1/save")).toBe(true),
    );
    const posted = calls.find((c) => c.path === "/v1/kb/teach/teach-1/save");
    expect(JSON.parse(posted?.body ?? "{}")).toEqual({
      items: [
        { kind: "fact", text: "Chilli powder is 120 rupees.", pinned: false },
        { kind: "fact", text: "Never promise same-day delivery.", pinned: false },
      ],
    });
  });

  it("does not save what the owner unticked", async () => {
    const { calls } = await renderKnowledge({
      "/v1/kb/teach/open": { teaching: teaching() },
      "POST /v1/kb/teach/teach-1/save": { facts_added: 1 },
    });
    fireEvent.click(await screen.findByLabelText("Keep: Never promise same-day delivery."));
    fireEvent.click(screen.getByRole("button", { name: "Save 1 fact" }));
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/kb/teach/teach-1/save")).toBe(true));
    const body = JSON.parse(calls.find((c) => c.path === "/v1/kb/teach/teach-1/save")?.body ?? "{}");
    expect(body.items).toEqual([{ kind: "fact", text: "Chilli powder is 120 rupees.", pinned: false }]);
  });

  it("asks Pip to teach the words in the box, and to read a photo or file attached to it", async () => {
    const asked: AssistantRequest[] = [];
    function Listener() {
      useAssistantRequests((request) => asked.push(request));
      return null;
    }
    render(<Listener />);
    const { calls } = await renderKnowledge();
    await chooseSomethingElse();
    fireEvent.change(await screen.findByLabelText("What should your agents know?"), {
      target: { value: "Chilli powder is 120 rupees." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Teach this" }));
    // Pip reading a file sits with the other file path, in the card's "A photo or file" way.
    fireEvent.click(screen.getByRole("radio", { name: "A photo or file" }));
    fireEvent.click(screen.getByRole("button", { name: /^Check each fact first/ }));
    expect(asked.map((a) => a.prompt)).toEqual([
      "Teach my agents this: Chilli powder is 120 rupees.",
      READ_FILE_REQUEST,
    ]);
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("does not offer Pip the box the words came from, until they are changed", async () => {
    // Pip filled the box with the same words and said to save there, where the only button asks
    // Pip again: the owner went round in a circle (2 Jan 2027).
    const seen: { holder: ReturnType<typeof useCopilotSurfaceHolder> } = { holder: null };
    function Probe() {
      seen.holder = useCopilotSurfaceHolder();
      return null;
    }
    render(<Probe />);
    await renderKnowledge();
    await chooseSomethingElse();
    const box = await screen.findByLabelText("What should your agents know?");
    const offered = () => seen.holder?.read().fields.map((field) => field.id) ?? [];
    fireEvent.change(box, { target: { value: "Chilli powder is 120 rupees." } });
    await waitFor(() => expect(offered()).toContain("kb-teach"));
    fireEvent.click(screen.getByRole("button", { name: "Teach this" }));
    await waitFor(() => expect(offered()).not.toContain("kb-teach"));
    fireEvent.change(box, { target: { value: "Chilli powder is 130 rupees." } });
    await waitFor(() => expect(offered()).toContain("kb-teach"));
  });

  /** A microphone that records one word, and an upload answered with a voice note being read. */
  function recordOneNote(): string[] {
    class SpeakingRecorder {
      static isTypeSupported = () => true;
      mimeType = "audio/webm";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {}
      stop() {
        this.ondataavailable?.({ data: new Blob(["voice"], { type: "audio/webm" }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", SpeakingRecorder);
    // The upload is the one request that is an XMLHttpRequest (`apiUpload`); it answers
    // with the voice teaching, which the screen then reads until it is heard.
    const uploaded: string[] = [];
    class UploadXhr {
      status = 0;
      responseText = "";
      withCredentials = false;
      readonly upload = new EventTarget();
      private readonly events = new EventTarget();
      private url = "";
      open(_method: string, url: string): void {
        this.url = url;
      }
      setRequestHeader(): void {}
      getResponseHeader(): string {
        return "application/json";
      }
      addEventListener(type: string, listener: EventListener): void {
        this.events.addEventListener(type, listener);
      }
      abort(): void {}
      send(): void {
        uploaded.push(this.url);
        queueMicrotask(() => {
          this.status = 201;
          this.responseText = JSON.stringify(
            teaching({ status: "reading", input_kind: "voice", words: null, items: [] }),
          );
          this.events.dispatchEvent(new Event("load"));
        });
      }
    }
    vi.stubGlobal("XMLHttpRequest", UploadXhr);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) },
    });
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: vi.fn(async () => ({ state: "granted" })) },
    });
    return uploaded;
  }

  it("puts the words heard in a voice note in the box to check, and sorts nothing", async () => {
    const uploaded = recordOneNote();
    try {
      const heard = teaching({ status: "heard", input_kind: "voice", words: "Chilli 120", items: [] });
      const { calls } = await renderKnowledge({

        "/v1/kb/teach/teach-1": heard,
        "POST /v1/kb/teach/teach-1/discard": { ...heard, status: "discarded" },
      });
      await chooseSomethingElse();
      await act(async () => {
        fireEvent.click(await screen.findByRole("button", { name: "Say it" }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Stop/ }));
      });
      const box = screen.getByLabelText("What should your agents know?") as HTMLTextAreaElement;
      await waitFor(() => expect(box.value).toBe("Chilli 120"));
      await waitFor(() => expect(calls.some((c) => c.path === "/v1/kb/teach/teach-1/discard")).toBe(true));
      expect(calls.some((c) => c.path.endsWith("/save"))).toBe(false);
      expect(uploaded.some((url) => url.endsWith("/v1/kb/teach/upload"))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("gives the box back when the recording can no longer be read", async () => {
    recordOneNote();
    try {
      await renderKnowledge({
        "/v1/kb/teach/teach-1": problem(404),
      });
      await chooseSomethingElse();
      await act(async () => {
        fireEvent.click(await screen.findByRole("button", { name: "Say it" }));
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Stop/ }));
      });
      expect(await screen.findByText("We could not hear that recording. Type it instead.")).toBeTruthy();
      expect((screen.getByLabelText("What should your agents know?") as HTMLTextAreaElement).disabled).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/** Opens a fact's menu and presses one of its items. */
async function fromMenu(fact: string, item: string) {
  fireEvent.click(await screen.findByRole("button", { name: `More actions for ${fact}` }));
  await act(async () => fireEvent.click(await screen.findByRole("menuitem", { name: item })));
}

describe("what it knows", () => {
  it("marks pinned facts and moves one up by sending the whole order", async () => {
    const { calls } = await renderKnowledge({
      "/v1/kb/knows": {
        facts: [
          { id: "f1", text: "Closed on Sundays.", question: null, pinned: true, origin: "quick_fact", created_at: "2026-10-10T10:00:00Z" },
          { id: "f2", text: "9 to 9", question: "Hours?", pinned: true, origin: "quick_fact", created_at: "2026-10-10T10:00:00Z" },
          { id: "f3", text: "We deliver in Kukatpally.", question: null, pinned: false, origin: "taught", created_at: "2026-10-10T10:00:00Z" },
        ],
        facts_state: "live",
        items: [
          { id: "u1", kind: "page", name: "Our menu", state: "live", url: "https://example.in/menu", updated_at: null },
        ],
        pinned_not_yet_on: [],
      },
      // Files and links are drawn from the uploads list, which carries each one's kind.
      "/v1/kb/uploads": [
        {
          id: "u1",
          source_id: "s1",
          name: "Our menu",
          source_kind: "url",
          ingest_status: "processed",
          ingest_detail: null,
          review_state: "approved",
          is_live: true,
          version: 1,
          filename: null,
          byte_size: null,
          source_url: "https://example.in/menu",
          text_provenance: null,
          change_detected_at: null,
        },
      ],
      "POST /v1/kb/facts/pinned-order": noContent(),
    });
    const pinned = await screen.findByRole("list", { name: "Pinned facts" });
    expect(within(pinned).getAllByRole("listitem").map((row) => row.textContent?.[0])).toEqual(["1", "2"]);
    expect(within(pinned).getByText("Hours?")).toBeTruthy();
    expect(screen.getByText("We deliver in Kukatpally.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Our menu" })).toBeTruthy();
    fireEvent.click(within(pinned).getAllByRole("button", { name: "Move up" })[1]!);
    await waitFor(() =>
      expect(JSON.parse(calls.find((c) => c.path === "/v1/kb/facts/pinned-order")?.body ?? "{}")).toEqual({
        ids: ["f2", "f1"],
      }),
    );
  });

  it("opens Edit on the fact as stored, not on text a Cancel left behind", async () => {
    await renderKnowledge({
      "/v1/kb/knows": {
        facts: [
          { id: "f3", text: "We deliver in Kukatpally.", question: null, pinned: false, origin: "taught", created_at: "2026-10-10T10:00:00Z" },
        ],
        facts_state: "live",
        items: [],
        pinned_not_yet_on: [],
      },
      "/v1/kb/uploads": [],
    });
    await screen.findByText("We deliver in Kukatpally.");
    await fromMenu("We deliver in Kukatpally.", "Edit");
    fireEvent.change(screen.getByLabelText("The fact"), { target: { value: "We deliver everywhere." } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await fromMenu("We deliver in Kukatpally.", "Edit");
    expect((screen.getByLabelText("The fact") as HTMLTextAreaElement).value).toBe("We deliver in Kukatpally.");
  });

  it("asks before a fact is removed", async () => {
    const { calls } = await renderKnowledge({
      "/v1/kb/knows": {
        facts: [
          { id: "f3", text: "We deliver in Kukatpally.", question: null, pinned: false, origin: "taught", created_at: "2026-10-10T10:00:00Z" },
        ],
        facts_state: "live",
        items: [],
        pinned_not_yet_on: [],
      },
      "/v1/kb/uploads": [],
      "DELETE /v1/kb/facts/f3": { still_in_scripts: [] },
    });
    await fromMenu("We deliver in Kukatpally.", "Remove");
    const question = await screen.findByRole("dialog", { name: "Remove this fact?" });
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    await act(async () => fireEvent.click(within(question).getByRole("button", { name: /^Remove/ })));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/v1/kb/facts/f3")).toBe(true));
  });

  it("names each agent that does not have the pinned facts yet, and links to its script", async () => {
    await renderKnowledge({
      "/v1/kb/knows": {
        facts: [
          { id: "f1", text: "Closed on Sundays.", question: null, pinned: true, origin: "quick_fact", created_at: "2026-10-10T10:00:00Z" },
        ],
        facts_state: "live",
        items: [],
        pinned_not_yet_on: [
          {
            agent_id: "agent-1",
            agent_name: "Front desk",
            reason: "waiting_put_live",
            sentence: "Not yet on Front desk: it has script changes waiting.",
          },
          {
            agent_id: "agent-2",
            agent_name: "Caller",
            reason: "on_the_way",
            sentence: "Being added to Caller. This takes a minute.",
          },
        ],
      },
    });
    const list = await screen.findByRole("list", { name: "Agents that do not have these facts yet" });
    expect(within(list).getByText(/Not yet on Front desk/)).toBeTruthy();
    expect(within(list).getByText(/Being added to Caller/)).toBeTruthy();
    const link = within(list).getByRole("link", { name: "Open Front desk" });
    expect(link.getAttribute("href")).toBe("/c/acme/agents/agent-1");
    expect(within(list).getAllByRole("link")).toHaveLength(1);
  });
});

describe("make this call a test", () => {
  const DRAFT = {
    call_id: "call-9",
    agent_id: "agent-1",
    agent_name: "Front desk",
    caller_lines: ["naa number [phone], chilli undha?"],
    title: "Asked about chilli",
  };
  const SAVED = {
    id: "case-1",
    agent_id: "agent-1",
    source_call_id: "call-9",
    title: "Asked about chilli",
    caller_lines: ["naa number [phone], chilli undha?"],
    expected: "Gives the chilli price.",
    status: "idle",
    last_result: null,
    last_error: null,
    last_run_at: null,
    last_prompt_version: null,
    created_at: "2026-10-10T10:00:00Z",
  };

  it("asks Pip to make the test and saves nothing itself", async () => {
    const asked: AssistantRequest[] = [];
    function Listener() {
      useAssistantRequests((request) => asked.push(request));
      return null;
    }
    render(<Listener />);
    const { calls } = await renderClientPage(<MakeCallTest callId="call-9" />, {
      "/v1/me": ME,
      "/v1/calls/call-9/test-case-draft": { ...DRAFT, pending: null },
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Let Pip make this call a test: / }));
    expect(asked.map((a) => a.prompt)).toEqual([MAKE_TEST_REQUEST]);
    expect(screen.queryByLabelText("What should the agent do?")).toBeNull();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("opens the form Pip filled in for the person to check, change and save", async () => {
    const { calls } = await renderClientPage(<MakeCallTest callId="call-9" />, {
      "/v1/me": ME,
      "/v1/calls/call-9/test-case-draft": {
        ...DRAFT,
        pending: { expected: "Gives the chilli price.", title: null },
      },
      "POST /v1/calls/call-9/test-case": SAVED,
    });
    const line = (await screen.findByLabelText("Caller line 1")) as HTMLInputElement;
    expect(line.value).toBe("naa number [phone], chilli undha?");
    const expected = screen.getByLabelText("What should the agent do?") as HTMLTextAreaElement;
    expect(expected.value).toBe("Gives the chilli price.");
    fireEvent.change(expected, { target: { value: "Looks up chilli and gives the price." } });
    fireEvent.click(screen.getByRole("button", { name: "Save test" }));
    await waitFor(() =>
      expect(JSON.parse(calls.find((c) => c.path === "/v1/calls/call-9/test-case")?.body ?? "{}")).toEqual({
        title: "Asked about chilli",
        caller_lines: ["naa number [phone], chilli undha?"],
        expected: "Looks up chilli and gives the price.",
      }),
    );
  });

  it("discards what Pip filled in", async () => {
    const { calls } = await renderClientPage(<MakeCallTest callId="call-9" />, {
      "/v1/me": ME,
      "/v1/calls/call-9/test-case-draft": { ...DRAFT, pending: { expected: null, title: null } },
      "DELETE /v1/calls/call-9/test-case-draft/pending": noContent(),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.method === "DELETE" && c.path === "/v1/calls/call-9/test-case-draft/pending"),
      ).toBe(true),
    );
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("says a discarded test is gone, and Undo brings the form back with its lines (33-63)", async () => {
    let pending: unknown = { expected: "Gives the chilli price.", title: null };
    await renderClientPage(
      <ToastProvider>
        <MakeCallTest callId="call-9" />
      </ToastProvider>,
      {
        "/v1/me": ME,
        "/v1/calls/call-9/test-case-draft": () => ({ ...DRAFT, pending }),
        "DELETE /v1/calls/call-9/test-case-draft/pending": () => {
          pending = null;
          return noContent();
        },
      },
    );
    fireEvent.change(await screen.findByLabelText("What should the agent do?"), {
      target: { value: "Looks up chilli." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByText("Test discarded")).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText("What should the agent do?")).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    const back = (await screen.findByLabelText("What should the agent do?")) as HTMLTextAreaElement;
    expect(back.value).toBe("Looks up chilli.");
    expect((screen.getByLabelText("Caller line 1") as HTMLInputElement).value).toContain("chilli undha?");
  });
});

describe("saved tests and the chat", () => {
  it("lists the owner's own tests as part of every run, with no run of their own (D-970)", async () => {
    const { calls } = await renderClientPage(<SavedTests agentId="agent-1" slug="acme" />, {
      "/v1/me": ME,
      "/v1/agents/agent-1/test-cases": {
        cases: [
          {
            id: "case-1",
            agent_id: "agent-1",
            source_call_id: "call-9",
            title: "Asked about chilli",
            short_title: "Asked about chilli",
            caller_lines: ["chilli undha?"],
            expected: "Gives the chilli price.",
            last_result: [{ said: "chilli undha?", reply: "Avunu, 120 rupees.", looked_up_knowledge: true, cut_short: false }],
            last_error: null,
            last_run_at: "2026-10-10T10:00:00Z",
            last_prompt_version: 3,
            created_at: "2026-10-10T10:00:00Z",
          },
        ],
        available: true,
        unavailable_reason: null,
        live_version: 4,
        cost_note: "Replies here are not charged.",
      },
    });
    expect(await screen.findByText("Asked about chilli")).toBeTruthy();
    expect(screen.getByText("Each new run asks these too.")).toBeTruthy();
    expect(screen.getByText("Should: Gives the chilli price.")).toBeTruthy();
    // One run button lives on the section, so the list has none of its own.
    expect(screen.queryByRole("button", { name: /Run/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Write a test" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Save a test from a call" }).getAttribute("href")).toBe("/c/acme/calls?agent_id=agent-1");
    expect(calls.some((c) => c.method === "POST")).toBe(false);

    // The button gives its place to the form, and the keyboard goes with it, both ways.
    fireEvent.click(screen.getByRole("button", { name: "Write a test" }));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "What the caller says" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Write a test" }));
  });

  it("chats with the live agent and keeps the conversation going", async () => {
    const { calls } = await renderClientPage(<TryChat agentId="agent-1" />, {
      "/v1/me": ME,
      ...chatReadiness(null),
      "POST /v1/agents/agent-1/try-chat": {
        session: "vr_1",
        reply: "Avunu andi, 120 rupees.",
        looked_up_knowledge: true,
        cut_short: false,
        stayed_quiet: false,
        cost_note: "Replies here are not charged.",
      },
    });
    fireEvent.change(await screen.findByLabelText("What the caller says"), { target: { value: "chilli undha?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Avunu andi, 120 rupees.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("What the caller says"), { target: { value: "delivery?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(calls.filter((c) => c.path === "/v1/agents/agent-1/try-chat")).toHaveLength(2));
    const second = JSON.parse(calls.filter((c) => c.path === "/v1/agents/agent-1/try-chat")[1]?.body ?? "{}");
    expect(second).toEqual({ message: "delivery?", session: "vr_1" });
  });

  it("counts a typed line as unsaved until it is sent", async () => {
    await renderClientPage(<TryChat agentId="agent-1" />, { "/v1/me": ME, ...chatReadiness(null) });
    const box = await screen.findByLabelText("What the caller says");
    expect(hasOpenDrafts()).toBe(false);
    fireEvent.change(box, { target: { value: "chilli undha?" } });
    expect(hasOpenDrafts()).toBe(true);
    fireEvent.change(box, { target: { value: "" } });
    expect(hasOpenDrafts()).toBe(false);
  });

  it("says that the agent stayed quiet where it would on a call", async () => {
    await renderClientPage(<TryChat agentId="agent-1" />, {
      "/v1/me": ME,
      ...chatReadiness(null),
      "POST /v1/agents/agent-1/try-chat": {
        session: "vr_1", reply: "", looked_up_knowledge: false, cut_short: false, stayed_quiet: true, cost_note: "",
      },
    });
    fireEvent.change(await screen.findByLabelText("What the caller says"), { target: { value: "put it on the table" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(STAYED_QUIET)).toBeTruthy();
  });

  it("holds Start over while a reply is on its way (audit W2)", async () => {
    let sent = 0;
    await renderClientPage(<TryChat agentId="agent-1" />, {
      "/v1/me": ME,
      ...chatReadiness(null),
      "POST /v1/agents/agent-1/try-chat": () =>
        ++sent === 1
          ? { session: "vr_1", reply: "Avunu andi.", looked_up_knowledge: false, cut_short: false, stayed_quiet: false, cost_note: null }
          : stillLoading(),
    });
    fireEvent.change(await screen.findByLabelText("What the caller says"), { target: { value: "chilli undha?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Avunu andi.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Start again" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("What the caller says"), { target: { value: "delivery?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    // Clearing now would let the late reply land in the new chat under the old session.
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Start again" }) as HTMLButtonElement).disabled).toBe(true),
    );
  });

  it("shows the server's sentence instead of a chat box until the agent is ready", async () => {
    const reason = "Chats and tests talk to the agent as the calling system holds it, so they open once it is ready.";
    const { calls } = await renderClientPage(<TryChat agentId="agent-1" />, {
      "/v1/me": ME,
      ...chatReadiness(reason),
    });
    expect(await screen.findByText(reason)).toBeTruthy();
    expect(screen.queryByLabelText("What the caller says")).toBeNull();
    expect(calls.some((c) => c.path.endsWith("/try-chat"))).toBe(false);
  });

  it("keeps what was typed when a send is refused", async () => {
    await renderClientPage(<TryChat agentId="agent-1" />, {
      "/v1/me": ME,
      ...chatReadiness(null),
      "POST /v1/agents/agent-1/try-chat": problem(409, {
        code: "ai_assist_exhausted",
        title: "This month's AI help is used up.",
        detail: "This month's AI help is used up.",
      }),
    });
    const box = (await screen.findByLabelText("What the caller says")) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "chilli undha?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/AI help is used up/)).toBeTruthy();
    expect(box.value).toBe("chilli undha?");
    expect(screen.queryByText("chilli undha?", { selector: "li" })).toBeNull();
  });
});

/** `GET .../script/tests`, which says whether the agent can be talked to yet. */
function chatReadiness(unavailable: string | null): Routes {
  return {
    "/v1/agents/agent-1/script/tests": {
      available: unavailable === null,
      unavailable_reason: unavailable,
      cost_note: "",
      latest: null,
      history: [],
    },
  };
}
