import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CopilotPanel } from "@/components/copilot/CopilotPanel";
import { API_BASE, type Session } from "@/lib/api/client";
import { PAUSE_WANTED_FROM_S, PIECE_MAX_S, SPEECH_MAX_S } from "@/lib/copilot/speech";
import { useCopilotSurface, useCopilotSurfaceHolder } from "@/lib/copilot/registry";
import { pageMemory } from "@/lib/pageMemory";

import { expectNoA11yViolations } from "./a11y";
import { requestPath } from "./requestPath";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

/**
 * Speaking to Pip (D-1319), in the real panel: a fake recorder, a fake loudness and a fake
 * server at the transport. Nothing here reaches a provider.
 */

const SESSION: Session = { orgSlug: "acme" };

// --- the microphone --------------------------------------------------------------------------

const recorders: FakeRecorder[] = [];
class FakeRecorder {
  static isTypeSupported = (type: string) => type === "audio/mp4";
  mimeType = "audio/mp4;codecs=mp4a.40.2";
  state: "inactive" | "recording" = "inactive";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(
    readonly stream: unknown,
    readonly options: MediaRecorderOptions,
  ) {
    recorders.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    // The browser hands the sound over a moment after it is asked to stop.
    setTimeout(() => {
      this.ondataavailable?.({ data: new Blob([`piece ${recorders.indexOf(this) + 1}`]) });
      this.onstop?.();
    }, 10);
  }
}

/** How loud it is now; null is a browser that cannot say. */
let loud: number | null;
class FakeAudio {
  state = "running";
  createAnalyser() {
    return { fftSize: 0, getFloatTimeDomainData: (into: Float32Array) => into.fill(loud ?? 0) };
  }
  createMediaStreamSource() {
    return { connect: () => undefined };
  }
  close = async () => undefined;
  resume = async () => undefined;
}

let track: { stop: ReturnType<typeof vi.fn>; muted: boolean; readyState: "live" | "ended" };
let getUserMedia: ReturnType<typeof vi.fn>;
let permission: PermissionState;

// --- the server --------------------------------------------------------------------------------

type Answer = { words: string } | { refuse: string; status: number; retryable: boolean } | "dropped";
/** What the server answers each piece with, in order; the last one repeats. */
let answers: Answer[];
/** Set, a test releases each answer itself. */
let held: (() => void)[] | null;
let speechOffered: boolean;
const sent: { url: string; type: string; body: Blob }[] = [];

class StubXhr {
  status = 0;
  responseText = "";
  withCredentials = false;
  private url = "";
  private events = new EventTarget();
  upload = new EventTarget();
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader() {}
  getResponseHeader() {
    return "application/json";
  }
  addEventListener(name: string, listener: EventListener) {
    this.events.addEventListener(name, listener);
  }
  abort() {
    this.events.dispatchEvent(new Event("abort"));
  }
  send(body: Blob) {
    sent.push({ url: this.url, type: body.type, body });
    const answer = answers.length > 1 ? answers.shift()! : answers[0];
    const reply = () => {
      if (answer === "dropped") {
        this.events.dispatchEvent(new Event("error"));
        return;
      }
      if ("words" in answer) {
        this.status = 200;
        this.responseText = JSON.stringify(answer);
      } else {
        this.status = answer.status;
        this.responseText = JSON.stringify({
          type: `https://whybvoice.com/problems/${answer.refuse}`,
          title: "No",
          status: answer.status,
          detail: "We could not turn that into words.",
          remediation: "Try again, or type it.",
          retryable: answer.retryable,
        });
      }
      this.events.dispatchEvent(new Event("load"));
    };
    if (held !== null) held.push(reply);
    else queueMicrotask(reply);
  }
}

const asked: string[] = [];
function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = requestPath(input);
      if (path.includes("/copilot/ask")) {
        asked.push((JSON.parse(String(init?.body)) as { question: string }).question);
        return new Response('event: done\ndata: {"disclosure":null,"metered":true}\n\n', {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      }
      return new Response(
        JSON.stringify({ turns: [], has_more: false, answering: false, uploads_available: true, speech_available: speechOffered }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }),
  );
}

// --- the panel ----------------------------------------------------------------------------------

function Screen() {
  useCopilotSurface({ route: "/t", title: "A test screen", realm: "client", fields: [], apply: () => {} });
  return null;
}

const onHolding = vi.fn();
function PanelMount({ hidden, realm }: { hidden: boolean; realm: "client" | "admin" }) {
  const holder = useCopilotSurfaceHolder();
  if (holder === null) return null;
  return (
    <CopilotPanel session={SESSION} holder={holder} realm={realm} labelledBy="t-panel" hidden={hidden} onHoldingChange={onHolding} />
  );
}

async function openPanel(realm: "client" | "admin" = "client") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (hidden: boolean) => (
    <QueryClientProvider client={client}>
      <h2 id="t-panel">Pip</h2>
      <Screen />
      <PanelMount hidden={hidden} realm={realm} />
    </QueryClientProvider>
  );
  const view = render(tree(false));
  await tick(0);
  return { ...view, close: () => view.rerender(tree(true)) };
}

const box = () => screen.getByLabelText<HTMLTextAreaElement>("Your question about this screen");
const ask = () => screen.getByRole<HTMLButtonElement>("button", { name: "Ask" });
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const press = async (name: string) => {
  await act(async () => void fireEvent.click(screen.getByRole("button", { name })));
  await tick(0);
};
const speak = () => press("Speak");
const finish = async () => {
  await press("Stop listening");
  await tick(50);
};
const type = (value: string) => fireEvent.change(box(), { target: { value } });

beforeEach(() => {
  vi.useFakeTimers();
  recorders.length = 0;
  sent.length = 0;
  asked.length = 0;
  answers = [{ words: "how many calls today" }];
  held = null;
  speechOffered = true;
  loud = 0.2;
  permission = "granted";
  track = { stop: vi.fn(), muted: false, readyState: "live" };
  getUserMedia = vi.fn(async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }));
  window.localStorage.clear();
  pageMemory.removeItem("pip-draft:client:acme");
  pageMemory.removeItem("pip-draft:admin:acme");
  onHolding.mockClear();
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("AudioContext", FakeAudio);
  vi.stubGlobal("XMLHttpRequest", StubXhr);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  Object.defineProperty(navigator, "permissions", { configurable: true, value: { query: async () => ({ state: permission }) } });
  stubFetch();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("speaking to Pip", () => {
  it("writes what was said into the box, to be read and sent by the person", async () => {
    await openPanel();
    await speak();
    expect(screen.getByText("0:00")).toBeTruthy();
    await tick(3000);
    expect(screen.getByText("0:03")).toBeTruthy();
    expect(ask().disabled).toBe(true);
    await finish();

    expect(box().value).toBe("how many calls today");
    expect(asked).toEqual([]);
    expect(track.stop).toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ url: `${API_BASE}/v1/copilot/speech`, type: "audio/mp4" });
    expect(recorders[0].options.audioBitsPerSecond).toBeLessThan(64_000);

    await act(async () => void fireEvent.click(ask()));
    await tick(0);
    expect(asked).toEqual(["how many calls today"]);
  });

  it("goes to the admin console's own route there", async () => {
    await openPanel("admin");
    await speak();
    await finish();
    expect(sent[0].url).toBe(`${API_BASE}/v1/admin/copilot/speech`);
  });

  it("has no microphone until the server says this console has one", async () => {
    speechOffered = false;
    await openPanel();
    expect(screen.queryByRole("button", { name: "Speak" })).toBeNull();
    expect(screen.getByRole("button", { name: "Attach files" })).toBeTruthy();
  });

  it("puts the words where the cursor stood, and leaves the cursor after them", async () => {
    await openPanel();
    act(() => box().focus());
    type("Show from yesterday");
    box().setSelectionRange(5, 5);
    answers = [{ words: "missed calls" }];
    await speak();
    await finish();
    expect(box().value).toBe("Show missed calls from yesterday");
    expect(box().selectionStart).toBe(17);
  });

  it("never gives the box the focus, which would open a phone's keyboard", async () => {
    await openPanel();
    act(() => box().blur());
    const focus = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
    await speak();
    await finish();
    expect(box().value).not.toBe("");
    expect(focus).not.toHaveBeenCalled();
    // And a press leaves the focus where it was.
    expect(fireEvent.mouseDown(screen.getByRole("button", { name: "Speak" }))).toBe(false);
  });

  it("lets the person type while it listens, and loses neither", async () => {
    await openPanel();
    held = [];
    answers = [{ words: "for Diwali" }];
    await speak();
    await tick(1000);
    type("Make a campaign");
    await finish();
    type("Make a new campaign");
    await act(async () => held!.shift()!());
    await tick(0);
    expect(box().value).toBe("Make a new campaign for Diwali");
  });

  it("takes Enter as the end of speaking, not as sending half of it", async () => {
    await openPanel();
    type("Tell me");
    await speak();
    fireEvent.keyDown(box(), { key: "Enter" });
    await tick(50);
    expect(asked).toEqual([]);
    expect(box().value).toBe("Tell me how many calls today");
  });

  it("is named, and says what it is doing to a screen reader", async () => {
    const view = await openPanel();
    await speak();
    await tick(1000);
    expect(screen.getAllByRole("status").some((line) => line.textContent?.startsWith("Listening."))).toBe(true);
    vi.useRealTimers();
    await expectNoA11yViolations(view.container, "Pip listening");
    vi.useFakeTimers();
  });
});

describe("speaking for longer than the provider hears at once", () => {
  it("cuts at a pause and writes each piece as it comes, in order", async () => {
    await openPanel();
    answers = [{ words: "call everyone who asked about the course" }, { words: "but not on Sunday" }];
    await speak();
    await tick((PAUSE_WANTED_FROM_S + 1) * 1000);
    expect(recorders).toHaveLength(1);
    loud = 0.004;
    await tick(500);
    loud = 0.2;
    await tick(200);
    expect(recorders).toHaveLength(2);
    // The first words are there while the person is still speaking.
    expect(box().value).toBe("call everyone who asked about the course");
    expect(screen.getByRole("button", { name: "Stop listening" })).toBeTruthy();
    expect(track.stop).not.toHaveBeenCalled();
    await finish();
    expect(box().value).toBe("call everyone who asked about the course but not on Sunday");
  });

  it("cuts before the limit for a person who never pauses, or a browser that cannot say", async () => {
    vi.stubGlobal("AudioContext", undefined);
    await openPanel();
    await speak();
    await tick((PIECE_MAX_S - 1) * 1000);
    expect(recorders).toHaveLength(1);
    await tick(1500);
    expect(recorders).toHaveLength(2);
  });

  it("stops kindly after two minutes, with every word kept", async () => {
    await openPanel();
    answers = [{ words: "and more" }];
    await speak();
    await tick(SPEECH_MAX_S * 1000 + 500);
    expect(screen.getByRole("button", { name: "Speak" })).toBeTruthy();
    expect(screen.getAllByText(/That was two minutes/).length).toBeGreaterThan(0);
    expect(sent.length).toBe(recorders.length);
    expect(box().value.split("and more")).toHaveLength(sent.length + 1);
    expect(ask().disabled).toBe(false);
  });
});

describe("when it goes wrong", () => {
  it("keeps the recording, and what came after it, for another try", async () => {
    await openPanel();
    type("Hello");
    answers = [{ refuse: "copilot_speech_busy", status: 503, retryable: true }, { words: "one" }, { words: "two" }];
    await speak();
    await tick(PIECE_MAX_S * 1000 + 300);
    expect(screen.getByRole("alert").textContent).toContain("We could not turn that into words.");
    await finish();
    // The piece that failed was sent again by the next, and nothing is out of order.
    expect(box().value).toBe("Hello one two");
    // Every word is in the box, so nothing is said to be missing or worth another try.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onHolding).toHaveBeenLastCalledWith(false);
  });

  it("offers Try again, and says it is still holding what was said", async () => {
    await openPanel();
    answers = ["dropped", { words: "call them back" }];
    await speak();
    await finish();
    expect(screen.getByRole("alert").textContent).toContain("Check your internet");
    expect(onHolding).toHaveBeenLastCalledWith(true);
    await press("Try again");
    await tick(0);
    expect(box().value).toBe("call them back");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onHolding).toHaveBeenLastCalledWith(false);
  });

  it("can be left out, and typed words go without it", async () => {
    await openPanel();
    type("Typed");
    answers = ["dropped"];
    await speak();
    await finish();
    expect(ask().disabled).toBe(false);
    await press("Leave it out");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(box().value).toBe("Typed");
  });

  it("can be cancelled while the words are on their way", async () => {
    await openPanel();
    held = [];
    type("Typed");
    await speak();
    await finish();
    expect(ask().disabled).toBe(true);
    await press("Leave out what I said");
    expect(ask().disabled).toBe(false);
    expect(box().value).toBe("Typed");
  });

  it("stops listening when the day's speech is used up, and offers no second try", async () => {
    await openPanel();
    answers = [{ refuse: "copilot_speech_daily_limit", status: 429, retryable: false }];
    await speak();
    await tick(PIECE_MAX_S * 1000 + 300);
    expect(screen.getByRole("button", { name: "Speak" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await tick(100);
    expect(sent).toHaveLength(1);
  });

  it("says when nothing was heard, and sends nothing a dead microphone recorded", async () => {
    await openPanel();
    loud = 0;
    await speak();
    await tick(5000);
    expect(screen.getByText(/No sound yet/)).toBeTruthy();
    await finish();
    expect(sent).toHaveLength(0);
    expect(screen.getByRole("alert").textContent).toContain("We did not hear any words.");
  });

  it("says so too when there was sound and no words in it", async () => {
    await openPanel();
    answers = [{ words: "" }];
    await speak();
    await finish();
    expect(screen.getByRole("alert").textContent).toContain("We did not hear any words.");
  });
});

describe("the microphone never outlives the box", () => {
  it("stops when the tab is hidden, and keeps what was said", async () => {
    await openPanel();
    await speak();
    await tick(2000);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await tick(50);
    expect(track.stop).toHaveBeenCalled();
    expect(box().value).toBe("how many calls today");
  });

  it.each([
    ["mutes it for a call", () => (track.muted = true)],
    ["takes it away", () => (track.readyState = "ended")],
  ])("stops when the phone %s, and keeps what was said", async (_how, take) => {
    await openPanel();
    await speak();
    await tick(2000);
    take();
    await tick(1500);
    expect(screen.getByRole("button", { name: "Speak" })).toBeTruthy();
    expect(screen.getAllByText(/Something else took the microphone/).length).toBeGreaterThan(0);
    expect(box().value).toBe("how many calls today");
  });

  it("stops when the panel is closed, and the words are there when it is opened again", async () => {
    const view = await openPanel();
    await speak();
    await tick(2000);
    expect(onHolding).toHaveBeenLastCalledWith(true);
    view.close();
    await tick(50);
    expect(track.stop).toHaveBeenCalled();
    expect(pageMemory.getItem("pip-draft:client:acme")).toBe("how many calls today");
  });

  it("sends nothing more once it is gone from the page", async () => {
    const view = await openPanel();
    await speak();
    await tick(2000);
    view.unmount();
    await tick(50);
    expect(track.stop).toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });
});

describe("asking for the microphone", () => {
  it("explains once on this browser, then takes one press, as an iPhone asks on every visit", async () => {
    permission = "prompt";
    await openPanel();
    await speak();
    const dialog = screen.getByRole("dialog", { name: "Allow your microphone" });
    expect(dialog.textContent).toContain("for you to check before you send them");
    await press("Allow microphone");
    expect(recorders).toHaveLength(1);
    await finish();
    await speak();
    expect(screen.queryByRole("dialog", { name: "Allow your microphone" })).toBeNull();
    expect(recorders).toHaveLength(2);
  });

  it("says how to unblock one, and typing goes on", async () => {
    permission = "denied";
    await openPanel();
    type("Typed");
    await speak();
    expect(screen.getByRole("dialog", { name: "Your microphone is blocked" })).toBeTruthy();
    await press("Type it instead");
    expect(box().value).toBe("Typed");
    expect(ask().disabled).toBe(false);
  });
});
