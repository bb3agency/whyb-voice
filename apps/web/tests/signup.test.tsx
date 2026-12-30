import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { SIGNUP_TERMS_PATH } from "@/lib/api/signup";
import { clientAuthn } from "@/lib/authn/clientAuthn";
import { keepAnswers, lastPlace } from "@/lib/authn/lastPlace";
import { rememberSession } from "@/lib/authn/signedOutNotice";
import { BUSINESS_TYPES_PATH } from "@/lib/businessTypes";

import { BUSINESS_TYPES_FIXTURE } from "./businessTypesFixture";
import { noContent, noReply, problem, stillLoading, stubApi, type ApiCall } from "./harness";
import { SIGNUP_TERMS_FIXTURE } from "./signupTermsFixture";

/**
 * Signup — the front door of the self-serve motion (D-34), with the flag ON.
 *
 * ## Why this file renders directly instead of using a harness helper
 *
 * `renderClientPage` wraps its subject in `ClientRealmProvider`, and this screen has no
 * realm: its caller is a Clerk-verified user with NO organization yet, which is the whole
 * point of `POST /v1/auth/signup` (lib/api/signup.ts). `renderAdminPage` is the closer
 * model — no provider — but signup mounts its OWN `Providers` (it is outside both app
 * shells and therefore outside their QueryClients), so wrapping it in a second
 * QueryClientProvider would test a composition the app does not have. `stubApi` is used
 * unchanged: the network is still the only seam, and `calls` is where hard rule 6 is
 * asserted.
 *
 * Every test here is negative. The screen's danger is not that it fails to create a
 * workspace; it is that it says it did.
 */

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/signup",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace, refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SELF_SERVE_SIGNUP_ENABLED = "true";
});

const SIGNUP = "/v1/auth/signup";

/** The response shape `POST /v1/auth/signup` returns on 201. */
const CREATED = {
  tenant_id: "0192f0aa-1111-7000-8000-000000000001",
  name: "Sri Sai Dental Care",
  slug: "sri-sai-dental-care",
  role: "owner",
  plan_tier: "self_serve",
  next_steps: ["Top up your wallet before any outbound call can go out."],
};

/** Making the account, and then the business: one address each. */
let SignupPage: () => React.ReactElement;
let BusinessSetupPage: () => React.ReactElement;

beforeAll(async () => {
  ({ default: SignupPage } = await import("@/app/signup/page"));
  ({ default: BusinessSetupPage } = await import("@/app/signup/business/page"));
});

beforeEach(() => {
  clientAuthn.reset();
  replace.mockClear();
  window.localStorage.clear();
});

function fill(): void {
  fireEvent.change(screen.getByLabelText("Business name"), {
    target: { value: "Sri Sai Dental Care" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Change" }));
  fireEvent.change(screen.getByLabelText("Your web address"), {
    target: { value: "sri-sai-dental" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Billing email or partner code" }));
  fireEvent.change(screen.getByLabelText("Billing email (optional)"), {
    target: { value: "owner@srisai.example" },
  });
  // A required choice with no default (founder, REDESIGN-2).
  fireEvent.change(screen.getByLabelText("Kind of business"), { target: { value: "clinic" } });
  tickBoth();
}

const agreementsTick = () => screen.getByRole("checkbox", { name: /^I accept the Terms of Service/ });
const pledgeTick = () => screen.getByRole("checkbox", { name: "I take this pledge for my business." });

function tickBoth(): void {
  fireEvent.click(agreementsTick());
  fireEvent.click(pledgeTick());
}

/**
 * Render and let the realm's restore settle before touching the form (D-177).
 *
 * The page mounts `ClientSessionProvider` and shows the workspace form only to a caller
 * with a live session — a stranger gets the panel explaining how accounts are obtained.
 * The restore is a `fetch`, so a synchronous `render` returns with neither branch decided
 * and `getByLabelText` finds nothing. `stubApi` answers the restore by default; this is
 * what waits for it.
 */
async function mount(): Promise<void> {
  await act(async () => {
    render(<BusinessSetupPage />);
  });
  // Two reads decide what renders: the session restore and whether signing up is open.
  await screen.findByRole("button", { name: "Set up my business" });
  // The kinds of business arrive from the server (`GET /v1/public/business-types`).
  await screen.findByRole("option", { name: "Clinic or health" });
  // So do the two ticks' texts (`GET /v1/public/signup-terms`).
  await screen.findByRole("checkbox", { name: "I take this pledge for my business." });
}

async function submit(routes: Record<string, unknown>): Promise<ApiCall[]> {
  const calls = stubApi(routes);
  await mount();
  fill();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Set up my business" }));
  });
  return calls;
}

/** Everything the screen is currently saying, as one string. */
function pageText(): string {
  return document.body.textContent ?? "";
}

describe("while the session is still being restored", () => {
  async function open() {
    const calls = stubApi({ "GET /v1/auth/client/session": stillLoading() });
    await act(async () => {
      render(<SignupPage />);
    });
    // Let the open/closed read land, so the page is past its own first skeleton.
    await vi.waitFor(() =>
      expect(calls.some((c) => c.path.endsWith("/sign-in-options"))).toBe(true),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.queryByText("Signing up online is closed")).toBeNull();
    expect(screen.queryByRole("button", { name: "Set up my business" })).toBeNull();
  }

  it("shows a tab that held a session the business form's own shape, never the create-account form", async () => {
    rememberSession("client");
    await open();
    expect(screen.queryByLabelText("Email address")).toBeNull();
    expect(screen.getByRole("heading", { name: "Tell us about your business" })).toBeTruthy();
    expect(screen.getAllByText("Opening the form…").length).toBeGreaterThan(0);
  });

  it("shows anybody else the create-account form at once", async () => {
    window.sessionStorage.clear();
    await open();
    expect(screen.getByLabelText("Email address")).toBeTruthy();
  });
});

describe("a refused signup", () => {
  it("renders the refusal and NOT a success state", async () => {
    await submit({
      [SIGNUP]: problem(503, {
        type: "https://whybvoice.com/problems/internal",
        title: "Service unavailable",
        detail: "We could not set up your business just now.",
        retryable: true,
      }),
    });

    expect(
      await screen.findByText("We could not set up your business just now."),
    ).toBeTruthy();
    // The three shapes a success would take. None of them may appear on a refusal.
    expect(pageText()).not.toContain("Sri Sai Dental Care is set up");
    expect(screen.queryByRole("link", { name: /^Open / })).toBeNull();
    expect(pageText()).not.toContain("/c/sri-sai-dental-care");
    // The form is still there to correct and resubmit — a refusal is not a dead end.
    expect(
      screen.queryByRole("button", { name: "Set up my business" }),
    ).not.toBeNull();
  });

  it("shows the kill switch as a closed door, not as a fault, and offers no form", async () => {
    await submit({
      [SIGNUP]: problem(403, {
        type: "https://whybvoice.com/problems/signup_disabled",
        title: "Signup disabled",
        detail: "Self-serve signup is not enabled on this deployment.",
        remediation: "Ask us to set your business up.",
      }),
    });

    const heading = await screen.findByText("Signing up online is closed");
    // The button that was pressed is gone, so the reader stands at what replaced its form.
    expect(document.activeElement).toBe(heading);
    // The server's own remediation, not ours.
    expect(pageText()).toContain(
      "Ask us to set your business up.",
    );
    // A form whose every submission is refused is a trap, so it is gone rather than
    // disabled — and there is certainly no success.
    expect(
      screen.queryByRole("button", { name: "Set up my business" }),
    ).toBeNull();
    expect(pageText()).not.toContain("Sri Sai Dental Care is set up");
  });

  it("confirms an unverified address on this page, and then sends the same answers again", async () => {
    /**
     * `email_not_verified` is a STEP, not a fault, and it is the ORDINARY state of an
     * account redeemed from an invitation (D-185): `POST /v1/auth/signup` requires
     * `users.email_verified_at` (`tenancy/signup.py::assert_email_verified`). So the code is
     * asked for in the form's place, and nobody types their answers twice.
     */
    let verified = false;
    const calls = await submit({
      [SIGNUP]: () =>
        verified
          ? CREATED
          : problem(422, {
              type: "https://whybvoice.com/problems/email_not_verified",
              title: "Confirm your email address first",
              detail: "Your email address has not been confirmed yet.",
            }),
      "POST /v1/auth/client/otp/request": noContent(),
      "POST /v1/auth/client/otp/verify": () => {
        verified = true;
        return noContent();
      },
    });

    const heading = await screen.findByRole("heading", { name: "Confirm your email address first" });
    expect(document.activeElement).toBe(heading);
    // Not dressed as either of the other two closures, which have different instructions.
    expect(pageText()).not.toContain("Signing up online is closed");

    // Pressed too soon: the same panel stands, so the second refusal has a line of its own.
    expect(pageText()).not.toContain("Not confirmed yet.");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "I have confirmed it already" }));
    });
    expect((await screen.findByText("Not confirmed yet.")).getAttribute("role")).toBe("status");

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Email me a code" }));
    });
    await act(async () => {
      fireEvent.change(await screen.findByLabelText("Six-digit code"), { target: { value: "123456" } });
    });

    expect(await screen.findByRole("heading", { name: "Sri Sai Dental Care is set up" })).toBeTruthy();
    const sent = calls.filter((c) => c.path === SIGNUP).map((c) => c.body);
    expect(sent).toHaveLength(3);
    expect(new Set(sent).size).toBe(1);
  });

  it("offers a retry for load-shedding, because that closure clears by itself", async () => {
    const calls = await submit({
      [SIGNUP]: problem(503, {
        type: "https://whybvoice.com/problems/signup_load_shed",
        title: "Not now",
        detail: "New accounts are paused.",
      }),
    });

    expect(await screen.findByText("Not right now")).toBeTruthy();
    // The kill switch's copy must NOT be what a transient closure says: it would send a
    // business to support over a five-minute window.
    expect(pageText()).not.toContain("Signing up online is closed");
    // "Try again" tries: the same answers go, without the form in between.
    const before = calls.filter((c) => c.path === SIGNUP).length;
    expect(pageText()).not.toContain("Still paused.");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    expect(await screen.findByText("Still paused.")).toBeTruthy();
    await vi.waitFor(() =>
      expect(calls.filter((c) => c.path === SIGNUP).length).toBe(before + 1),
    );
    expect(screen.queryByLabelText("Business name")).toBeNull();
  });
});

describe("a signup whose answer never arrived", () => {
  const MINE = "GET /v1/auth/client/accounts";

  it("shows the business it made, rather than offering to make another", async () => {
    let made = false;
    await submit({
      [SIGNUP]: () => {
        made = true;
        return noReply();
      },
      [MINE]: () => ({
        accounts: made ? [{ name: "Sri Sai Dental Care", role: "owner", slug: "sri-sai-dental" }] : [],
      }),
    });
    expect(await screen.findByRole("heading", { name: "Sri Sai Dental Care is set up" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Meet your agent/ }).getAttribute("href")).toBe(
      "/c/sri-sai-dental/agents/first",
    );
  });

  it("says it could not confirm, and keeps the answers, when there is no such business", async () => {
    await submit({ [SIGNUP]: noReply(), [MINE]: { accounts: [] } });
    await vi.waitFor(() => expect(pageText()).toContain("We could not confirm that went through"));
    expect((screen.getByLabelText("Business name") as HTMLInputElement).value).toBe("Sri Sai Dental Care");
  });
});

describe("what the form could not load", () => {
  it("asks for the agreements again when the form is sent without them, and sends nothing", async () => {
    let down = true;
    const calls = stubApi({
      [SIGNUP]: CREATED,
      [SIGNUP_TERMS_PATH]: () =>
        down ? problem(503, { title: "Down", detail: "Down.", retryable: true }) : SIGNUP_TERMS_FIXTURE,
    });
    await act(async () => {
      render(<BusinessSetupPage />);
    });
    await screen.findByRole("option", { name: "Clinic or health" });
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Sri Sai Dental Care" } });
    fireEvent.change(screen.getByLabelText("Kind of business"), { target: { value: "clinic" } });
    down = false;
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Set up my business" }));
    });
    expect(await screen.findByRole("checkbox", { name: "I take this pledge for my business." })).toBeTruthy();
    expect(calls.some((c) => c.path === SIGNUP)).toBe(false);
  });

  it("loads the kinds of business again without losing what was typed", async () => {
    let down = true;
    stubApi({
      [BUSINESS_TYPES_PATH]: () =>
        down
          ? problem(503, { title: "Down", detail: "Down.", retryable: true })
          : { choices: [{ value: "clinic", label: "Clinic or health" }] },
    });
    await act(async () => {
      render(<BusinessSetupPage />);
    });
    fireEvent.change(await screen.findByLabelText("Business name"), { target: { value: "Sri Sai" } });
    expect(await screen.findByText("The list did not load.", {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Not loaded" })).toBeTruthy();
    // Sending it asks for no choice from a list that is not there.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set up my business" }));
    });
    expect(screen.getByText("The list did not load.")).toBeTruthy();
    expect(pageText()).not.toContain("Choose the kind of business you run.");
    down = false;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    expect(await screen.findByRole("option", { name: "Clinic or health" })).toBeTruthy();
    expect((screen.getByLabelText("Business name") as HTMLInputElement).value).toBe("Sri Sai");
  });
});

describe("field-level refusals", () => {
  it("puts the server's message on the field it is about, and announces it there", async () => {
    await submit({
      [SIGNUP]: problem(422, {
        type: "https://whybvoice.com/problems/validation_error",
        title: "Invalid",
        detail: "Check your answers.",
        fields: [
          {
            field: "slug",
            rule: "slug_taken",
            message: "That name is already taken.",
          },
        ],
      }),
    });

    const input = (await screen.findByLabelText(
      "Your web address",
    )) as HTMLInputElement;
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const describedBy = input.getAttribute("aria-describedby") ?? "";
    const described = describedBy
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    expect(described).toContain("That name is already taken.");
    expect(document.activeElement).toBe(input);

    // Said once. The summary points at the field rather than repeating it, so a client
    // reading the top of the page and a client tabbing the form get one message each.
    expect(pageText().split("That name is already taken.").length - 1).toBe(1);
    expect(pageText()).not.toContain("Sri Sai Dental Care is set up");
  });

  it("says an address taken since the check at the address, and nowhere else", async () => {
    await submit({
      [SIGNUP]: problem(409, {
        type: "https://whybvoice.com/problems/slug_taken",
        title: "That web address is taken",
        detail: "Another account already uses /c/sri-sai-dental.",
        remediation: "Choose another web address, for example 'sri-sai-dental-2'.",
        fields: [{ field: "slug", rule: "unique", message: "Taken. Choose another web address." }],
      }),
    });
    const input = screen.getByLabelText("Your web address") as HTMLInputElement;
    await vi.waitFor(() => expect(document.activeElement).toBe(input));
    expect(pageText()).toContain("That address is taken. Choose another web address, for example 'sri-sai-dental-2'.");
    expect(pageText()).not.toContain("Another account already uses");
    // In the box, not greyed behind it, so it takes one more character to make it free.
    expect(input.value).toBe("sri-sai-dental");
    expect(screen.queryByText("Free")).toBeNull();
    fireEvent.change(input, { target: { value: "sri-sai-dental-2" } });
    expect(input.getAttribute("aria-invalid")).toBeNull();
  });

  it("never drops a message about a field this form does not render", async () => {
    await submit({
      [SIGNUP]: problem(422, {
        type: "https://whybvoice.com/problems/validation_error",
        title: "Invalid",
        detail: "Check your answers.",
        fields: [
          {
            field: "plan_tier",
            rule: "not_self_assignable",
            message: "That tier is not open to you.",
          },
        ],
      }),
    });

    // `plan_tier` is sent by this form but has no control on it, so there is nowhere to
    // put the message except the summary — and a refusal the user never sees is worse
    // than one shown twice.
    expect(
      await screen.findByText("That tier is not open to you."),
    ).toBeTruthy();
    expect(pageText()).not.toContain("Sri Sai Dental Care is set up");
  });
});

describe("what a prospect types", () => {
  it("travels in the POST body and never in a URL (hard rule 6)", async () => {
    const calls = await submit({ [SIGNUP]: CREATED });

    // Asserted BEFORE the count, so the failure a future "check whether this slug is
    // free" GET produces names the rule it broke rather than reading as an off-by-one.
    // Not "no query string on the signup path" — nothing typed may appear ANYWHERE in
    // the URL of ANY request the screen made. A business name in a URL lands in access
    // logs, proxy logs and the next request's Referer.
    for (const made of calls) {
      expect(
        made.url,
        "no request may carry typed input in its URL",
      ).not.toContain("?");
      expect(made.url.toLowerCase()).not.toContain("sri-sai-dental");
      expect(made.url).not.toContain("owner@srisai.example");
      expect(made.url).not.toContain("Sri%20Sai");
    }
    // SEVEN calls: the session restore, the person's businesses, who invited them, the sign-up switch, the business
    // types and the signup terms on mount, then the signup.
    // Named rather than counted away, so an eighth call still fails this the way it should.
    expect(calls.map((c) => c.path).sort()).toEqual(
      [
        "/v1/auth/client/session",
        "/v1/auth/client/accounts",
        "/v1/auth/client/invitations",
        "/v1/auth/client/sign-in-options",
        BUSINESS_TYPES_PATH,
        SIGNUP_TERMS_PATH,
        SIGNUP,
      ].sort(),
    );
    const call = calls.find((c) => c.path === SIGNUP)!;
    expect(call.method).toBe("POST");
    expect(call.path).toBe(SIGNUP);
    const body = JSON.parse(call.body ?? "{}");
    expect(body.business_name).toBe("Sri Sai Dental Care");
    expect(body.billing_email).toBe("owner@srisai.example");
  });

  it("makes no request at all before the form is submitted", async () => {
    const calls = stubApi({});
    await mount();
    fill();
    // The session restore, the person's businesses, who invited them, the sign-up switch, the business types and
    // the signup terms are the calls a mount may make, and none is "what a prospect typed" — nothing this screen
    // collects has been sent.
    expect(calls.map((c) => c.path).sort()).toEqual(
      ["/v1/auth/client/session", "/v1/auth/client/accounts", "/v1/auth/client/invitations", "/v1/auth/client/sign-in-options", BUSINESS_TYPES_PATH, SIGNUP_TERMS_PATH].sort(),
    );
  });
});

describe("the success panel", () => {
  it("claims nothing the API did not send", async () => {
    await submit({ [SIGNUP]: { ...CREATED, next_steps: [] } });

    expect(
      await screen.findByRole("heading", { name: "Sri Sai Dental Care is set up" }),
    ).toBeTruthy();
    // An empty `next_steps` is the server saying there is nothing outstanding it wants to
    // name here. The screen must not invent the compliance list it happens to know about
    // — the wallet gate and the KYC requirement are the server's sentence (SURFACES §2c),
    // and a second copy here is a second copy to keep in step.
    const text = pageText();
    expect(text).not.toContain("Top up");
    expect(text).not.toContain("KYC");
    expect(text).not.toContain("verified number");
    // The role and the slug are printed from the response, so a response that named a
    // different one would print that one.
    expect(text).toContain("/c/sri-sai-dental-care");
    expect(text).toContain("owner");
  });

  it("leads on to the agent, saying what its guide asks for in order", async () => {
    await submit({ [SIGNUP]: CREATED });
    const next = await screen.findByRole("list", { name: "What happens next" });
    expect(within(next).getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      expect.stringContaining("Tell it about your business"),
      expect.stringContaining("Give it a name and a voice"),
      expect.stringContaining("Hear it"),
    ]);
  });

  it("puts the business on the card as it is typed, and finished once it is made", async () => {
    stubApi({ [SIGNUP]: CREATED });
    await mount();
    const card = within(screen.getByRole("complementary", { name: "Your business" }));
    expect(card.getAllByText("Your business").length).toBeGreaterThan(0);
    fill();
    expect(card.getAllByText("Sri Sai Dental Care").length).toBeGreaterThan(0);
    const clinic = BUSINESS_TYPES_FIXTURE.choices.find((choice) => choice.value === "clinic")!;
    const first = clinic.hint.split(",")[0]!.trim();
    expect(card.getByText(new RegExp(`^${first}$`, "i"))).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set up my business" }));
    });
    expect(await card.findByText("Free trial started")).toBeTruthy();
    expect(card.getByText("You are its owner.")).toBeTruthy();
  });
});

describe("the framing this screen has to carry itself", () => {
  it("scrolls on its own, because globals.css hides the document's overflow", async () => {
    stubApi({});
    let container!: HTMLElement;
    await act(async () => {
      ({ container } = render(<SignupPage />));
    });
    // `html, body { overflow: hidden }` is there for the `/c` and `/admin` shells, and
    // this route has neither. Without an overflow container of its own the submit button
    // is simply unreachable on a short viewport — a bug no type checker can see.
    expect(container.firstElementChild?.className).toContain("overflow-y-auto");
  });
});

describe("the web address (e2e audit OB-22)", () => {
  it("is derived from the name and asked for only when the owner wants to change it", async () => {
    stubApi({});
    await mount();
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Lakeview Properties" } });
    expect(screen.queryByLabelText("Your web address")).toBeNull();
    expect(pageText()).toContain("/c/lakeview-properties");
    expect(pageText()).not.toContain("Workspace URL");
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Your web address"));
  });

  it("is asked for at once when the name cannot become one", async () => {
    stubApi({});
    await mount();
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "★ ★ ★" } });
    expect(screen.getByLabelText("Your web address")).toBeTruthy();
  });

  it("waits for a short name to be finished before asking for one", async () => {
    stubApi({});
    await mount();
    const name = screen.getByLabelText("Business name");
    fireEvent.change(name, { target: { value: "Sr" } });
    expect(screen.queryByLabelText("Your web address")).toBeNull();
    fireEvent.change(name, { target: { value: "Om" } });
    fireEvent.blur(name);
    expect(screen.getByLabelText("Your web address")).toBeTruthy();
  });

  it("asks for one, and sends nothing, when a short name is sent from its own box", async () => {
    const calls = stubApi({ [SIGNUP]: CREATED });
    await mount();
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Om" } });
    fireEvent.change(screen.getByLabelText("Kind of business"), { target: { value: "clinic" } });
    tickBoth();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set up my business" }));
    });
    expect(document.activeElement).toBe(screen.getByLabelText("Your web address"));
    expect(calls.some((c) => c.path === SIGNUP)).toBe(false);
  });
});

describe("the kind of business", () => {
  it("has no default and is refused in our words until one is chosen", async () => {
    const calls = stubApi({});
    await mount();
    const kind = screen.getByLabelText("Kind of business") as HTMLSelectElement;
    expect(kind.value).toBe("");
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Lakeview Properties" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set up my business" }));
    });
    expect(await screen.findByText("Choose the kind of business you run.")).toBeTruthy();
    expect(calls.some((c) => c.method === "POST" && c.path.includes("signup"))).toBe(false);
  });
});

describe("what a kind of business brings", () => {
  it("is said under the choice, in the server's words, and is the choice's description", async () => {
    stubApi({});
    await mount();
    const kind = screen.getByLabelText("Kind of business");
    const said = () => document.getElementById(kind.getAttribute("aria-describedby") ?? "")?.textContent;
    expect(said()).toBe("Shapes your agent's questions and what it notes.");
    fireEvent.change(kind, { target: { value: "clinic" } });
    expect(said()).toMatch(/^For each person you will see: \S/);
  });
});

describe("a web address someone else holds (W1.8)", () => {
  const AVAILABILITY = "POST /v1/auth/signup/slug-availability";
  const takenUnless = (free: string) => (call: ApiCall) => {
    const { slug } = JSON.parse(call.body ?? "{}") as { slug: string };
    return slug === free
      ? { slug, available: true, reason: null, message: null, suggestion: null }
      : { slug, available: false, reason: "taken", message: "Taken. Choose another web address.", suggestion: free };
  };

  it("fills in a free one in place of the one we would make, and says so", async () => {
    const calls = stubApi({ [AVAILABILITY]: takenUnless("rytu-khata-2") });
    await mount();
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Rytu Khata" } });
    expect(await screen.findByText("/c/rytu-khata is taken, so yours is this one.", {}, { timeout: 3000 })).toBeTruthy();
    expect(pageText()).toContain("/c/rytu-khata-2");
    expect(await screen.findByText("Free", {}, { timeout: 3000 })).toBeTruthy();
    // Asked in the body, never the URL (hard rule 6).
    for (const made of calls) expect(made.url).not.toContain("rytu");
  });

  it("offers the free one for an address typed, and sends nothing while it is taken", async () => {
    const calls = stubApi({ [AVAILABILITY]: takenUnless("sri-sai-dental-2"), [SIGNUP]: CREATED });
    await mount();
    fill();
    expect(await screen.findByText("That address is taken.", {}, { timeout: 3000 })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set up my business" }));
    });
    expect(calls.some((c) => c.path === SIGNUP)).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Use sri-sai-dental-2" }));
    const address = screen.getByLabelText("Your web address") as HTMLInputElement;
    expect(address.value).toBe("sri-sai-dental-2");
    // The pressed button is gone with the refusal.
    expect(document.activeElement).toBe(address);
    expect(await screen.findByText("Free", {}, { timeout: 3000 })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set up my business" }));
    });
    const sent = calls.find((c) => c.path === SIGNUP);
    expect(JSON.parse(sent?.body ?? "{}").slug).toBe("sri-sai-dental-2");
  });

  it("never says the address of the business just made is taken", async () => {
    // Pressed before the typing paused: the check would now find the business's own address.
    const calls = stubApi({
      [AVAILABILITY]: takenUnless("sri-sai-dental-care-2"),
      [SIGNUP]: CREATED,
    });
    await mount();
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: CREATED.name } });
    fireEvent.change(screen.getByLabelText("Kind of business"), { target: { value: "clinic" } });
    tickBoth();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set up my business" }));
    });
    await screen.findByRole("heading", { name: "Sri Sai Dental Care is set up" });
    await act(async () => {
      await new Promise((done) => setTimeout(done, 700));
    });
    expect(calls.some((c) => c.path.endsWith("slug-availability"))).toBe(false);
    expect(pageText()).toContain("/c/sri-sai-dental-care");
    expect(pageText()).not.toContain("sri-sai-dental-care-2");
  });

  it("says why a reserved address cannot be had", async () => {
    stubApi({
      [AVAILABILITY]: {
        slug: "dashboard",
        available: false,
        reason: "reserved",
        message: "Reserved. Choose another web address.",
        suggestion: null,
      },
    });
    await mount();
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Dashboard" } });
    expect(await screen.findByText("Reserved. Choose another web address.", {}, { timeout: 3000 })).toBeTruthy();
  });
});

describe("the agreements and the pledge (D-855: two ticks, asked once)", () => {
  it("are two separate ticks, neither ticked, with each document a link and the pledge in full", async () => {
    stubApi({});
    await mount();
    expect((agreementsTick() as HTMLInputElement).checked).toBe(false);
    expect((pledgeTick() as HTMLInputElement).checked).toBe(false);
    for (const doc of SIGNUP_TERMS_FIXTURE.documents) {
      const link = screen.getByRole("link", { name: new RegExp(`^${doc.title}`) });
      expect(link.getAttribute("href")).toBe(doc.href);
    }
    expect(pageText()).toContain("No cold calls. We call only people who already deal with us.");
  });

  it("sends nothing while either is unticked, and says which", async () => {
    for (const untick of [agreementsTick, pledgeTick]) {
      const calls = stubApi({ [SIGNUP]: CREATED });
      const { unmount } = await act(async () => render(<BusinessSetupPage />));
      await screen.findByRole("checkbox", { name: "I take this pledge for my business." });
      await screen.findByRole("option", { name: "Clinic or health" });
      fill();
      fireEvent.click(untick());
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Set up my business" }));
      });
      expect(calls.some((c) => c.path === SIGNUP)).toBe(false);
      expect(
        screen.queryByText("Tick to accept the agreements.") ?? screen.queryByText("Tick to take the pledge."),
      ).not.toBeNull();
      unmount();
      window.localStorage.clear();
    }
  });

  it("carries every document's version, the wording's version and the pledge's, as served", async () => {
    const calls = await submit({ [SIGNUP]: CREATED });
    await screen.findByRole("heading", { name: "Sri Sai Dental Care is set up" });
    const body = JSON.parse(calls.find((c) => c.path === SIGNUP)?.body ?? "{}");
    expect(body.agreements).toEqual({
      documents: SIGNUP_TERMS_FIXTURE.documents.map(({ slug, version }) => ({ slug, version })),
      statement_version: SIGNUP_TERMS_FIXTURE.acceptance_statement_version,
    });
    expect(body.pledge).toEqual({
      version: SIGNUP_TERMS_FIXTURE.pledge_version,
      text_sha256: SIGNUP_TERMS_FIXTURE.pledge_text_sha256,
    });
  });

  it("reads the texts again and asks again when they changed while the form was open", async () => {
    const calls = await submit({
      [SIGNUP]: problem(422, {
        type: "https://whybvoice.com/problems/legal_version_not_current",
        title: "Out of date",
        detail: "The version of this document on your screen is out of date.",
      }),
    });
    expect(await screen.findByText("The agreements have just changed")).toBeTruthy();
    await vi.waitFor(() =>
      expect(calls.filter((c) => c.path === SIGNUP_TERMS_PATH).length).toBeGreaterThan(1),
    );
    expect((agreementsTick() as HTMLInputElement).checked).toBe(false);
    expect((pledgeTick() as HTMLInputElement).checked).toBe(false);
    expect(pageText()).not.toContain("Sri Sai Dental Care is set up");
  });
});

describe("a person a partner sent (D-1055)", () => {
  const SIGNED_OUT = {
    "GET /v1/auth/client/session": problem(401, { code: "unauthorized", title: "Signed out" }),
    "GET /v1/auth/client/sign-in-options": { google: true, self_serve_signup: true },
  };

  it("keeps the partner's code through Google and through the sign-in page", async () => {
    window.history.replaceState(null, "", "/signup?partner=TILES24");
    const calls = stubApi({
      ...SIGNED_OUT,
      "POST /v1/auth/client/google/start": problem(503, { code: "google_unreachable" }),
    });
    await act(async () => {
      render(<SignupPage />);
    });
    const back = `/c?partner=TILES24`;
    fireEvent.click(await screen.findByRole("button", { name: "Continue with Google" }));
    await vi.waitFor(() => {
      const start = calls.find((c) => c.path.endsWith("/google/start"));
      expect(JSON.parse(start?.body ?? "{}")).toEqual({ next: back });
    });
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(
      `/auth/sign-in?next=${encodeURIComponent(back)}`,
    );
    window.history.replaceState(null, "", "/signup");
  });
});

describe("the code step", () => {
  it("shows the address it was asked for, so a slip in it is seen", async () => {
    stubApi({
      "GET /v1/auth/client/session": problem(401, { code: "unauthorized", title: "Signed out" }),
      "POST /v1/auth/client/signup/start": null,
    });
    await act(async () => {
      render(<SignupPage />);
    });
    fireEvent.change(await screen.findByLabelText("Email address"), {
      target: { value: "owner@srisai.exmaple" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Email me a code" }));
    await screen.findByText("Check your email");
    expect(pageText()).toContain("If owner@srisai.exmaple is new, a six-digit code is on its way.");
  });
});

describe("a signed-in person who may not belong on this form", () => {
  it("tells an owner about the business they have, with the way to it", async () => {
    stubApi({
      "GET /v1/auth/client/accounts": {
        accounts: [{ slug: "sri-sai", name: "Sri Sai Tiles", role: "owner" }],
        more: false,
      },
    });
    await mount();
    expect(screen.getByText("You already have Sri Sai Tiles here")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open it" }).getAttribute("href")).toMatch(/\/c$/);
  });

  it("promises an owner of another business no free trial before it is known", async () => {
    stubApi({
      "GET /v1/auth/client/accounts": { accounts: [{ slug: "sri-sai", name: "Sri Sai Tiles", role: "owner" }], more: false },
      "POST /v1/auth/signup/slug-availability": (call: ApiCall) => ({
        slug: (JSON.parse(call.body ?? "{}") as { slug: string }).slug,
        available: true,
        reason: null,
        message: null,
        suggestion: null,
        free_trial: false,
      }),
    });
    await mount();
    expect(pageText()).not.toContain("Free trial starts now");
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Rytu Khata" } });
    expect(await screen.findByText(/Your other business used the free trial/, {}, { timeout: 3000 })).toBeTruthy();
  });

  it("still shows the form when the businesses cannot be read", async () => {
    stubApi({ "GET /v1/auth/client/accounts": problem(500, { title: "Server error" }) });
    await mount();
    expect(pageText()).not.toContain("You already have");
  });

  it("offers somebody who was invited to join, and leaves the form for a business of their own", async () => {
    const invitation = { id: "inv-1", business: "Sunrise Clinic", role: "staff", invited_by: "Dr Asha Rao" };
    const calls = stubApi({
      "GET /v1/auth/client/invitations": { invitations: [invitation] },
      "POST /v1/auth/client/invitations/inv-1/join": problem(409, {
        type: "urn:whyb:conflict/account_closed",
        title: "Conflict",
        detail: "This business has closed its account, so nobody can join it.",
        kind: "conflict",
      }),
    });
    await mount();
    expect(screen.getByText("Sunrise Clinic invited you")).toBeTruthy();
    expect(pageText()).toContain("Dr Asha Rao asked you to join as a staff member.");
    expect(screen.getByLabelText("Business name")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Join Sunrise Clinic" }));
    await vi.waitFor(() => expect(pageText()).toContain("This business has closed its account"));
    expect(calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([
      "/v1/auth/client/invitations/inv-1/join",
    ]);
  });

  it("goes to the business once it is joined", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, href: window.location.href, origin: window.location.origin, search: "", assign });
    stubApi({
      "GET /v1/auth/client/invitations": {
        invitations: [{ id: "inv-1", business: "Sunrise Clinic", role: "owner", invited_by: null }],
      },
      "POST /v1/auth/client/invitations/inv-1/join": { slug: "sunrise-clinic", role: "owner" },
    });
    await mount();
    expect(pageText()).toContain("Join them as an owner.");
    fireEvent.click(screen.getByRole("button", { name: "Join Sunrise Clinic" }));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(expect.stringContaining("/c/sunrise-clinic")));
  });

  it("offers a way out of the wrong login, and says so when it did not work", async () => {
    const calls = stubApi({ "POST /v1/auth/client/logout": problem(503, { title: "Down" }) });
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect((await screen.findByRole("alert")).textContent).toContain("You may still be signed in");
    expect(calls.some((c) => c.path === "/v1/auth/client/logout")).toBe(true);
  });
});

describe("the two steps, each at its own address (D-1184)", () => {
  const SIGNED_OUT = {
    "GET /v1/auth/client/session": problem(401, {
      type: "urn:whyb:auth/unauthorized",
      title: "Unauthorized",
      detail: "Sign in again.",
      kind: "auth",
    }),
  };

  it("sends somebody signed in from making an account on to the business, with the partner's code", async () => {
    window.history.replaceState(null, "", "/signup?partner=TILES24");
    stubApi({});
    await act(async () => void render(<SignupPage />));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/signup/business?partner=TILES24"));
    expect(screen.queryByLabelText("Email address")).toBeNull();
    window.history.replaceState(null, "", "/signup");
  });

  it("paints the business form's own shape from the server, never the account form", () => {
    const html = renderToStaticMarkup(<BusinessSetupPage />);
    expect(html).toContain("Tell us about your business");
    expect(html).not.toContain("Continue with Google");
    // The panel of the product beside it, and the moving field of letters, are gone (founder, 24 Dec
    // 2026). What moves here is the light its card stands on, and nothing else (25 Dec 2026).
    expect(html).not.toContain("Lead captured");
    const shape = document.createElement("div");
    shape.innerHTML = html;
    expect(shape.querySelector("[data-light]")?.getAttribute("data-light")).toBe("sunrise");
    expect([...shape.querySelectorAll("canvas")].filter((canvas) => !canvas.closest("[data-light]"))).toHaveLength(0);
  });

  it("sends somebody signed out to sign in", async () => {
    stubApi(SIGNED_OUT);
    await act(async () => void render(<BusinessSetupPage />));
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/auth/sign-in?next=%2Fc"));
  });
});

describe("a set-up left half-way", () => {
  const name = () => (screen.getByLabelText("Business name") as HTMLInputElement).value;
  const typeSome = () => {
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Sri Developers" } });
    fireEvent.change(screen.getByLabelText("Kind of business"), { target: { value: "clinic" } });
    tickBoth();
  };

  it("has its answers when the same person comes back, and asks for both ticks again", async () => {
    stubApi({});
    await mount();
    typeSome();
    expect(lastPlace()).toBe("setup");
    cleanup();
    await mount();
    expect(name()).toBe("Sri Developers");
    expect((screen.getByLabelText("Kind of business") as HTMLSelectElement).value).toBe("clinic");
    expect((agreementsTick() as HTMLInputElement).checked).toBe(false);
    expect((pledgeTick() as HTMLInputElement).checked).toBe(false);
  });

  it("is never shown to another person in the same browser", async () => {
    keepAnswers("somebody-else", {
      businessName: "Not yours",
      slug: "",
      vertical: "clinic",
      billingEmail: "a@b.example",
      partnerCode: "",
      mobile: "",
    });
    stubApi({});
    await mount();
    expect(name()).toBe("");
  });

  it("sends the WhatsApp number when one is given, and says when it is half typed", async () => {
    const calls = stubApi({ [SIGNUP]: CREATED });
    await mount();
    fill();
    const number = screen.getByLabelText("Your WhatsApp number (optional)") as HTMLInputElement;
    fireEvent.change(number, { target: { value: "98480" } });
    fireEvent.click(screen.getByRole("button", { name: "Set up my business" }));
    expect(await screen.findByText("Enter a 10-digit mobile number.")).toBeTruthy();
    expect(document.activeElement).toBe(number);
    const made = () => calls.filter((c) => c.path === "/v1/auth/signup");
    expect(made()).toHaveLength(0);
    fireEvent.change(number, { target: { value: "98480 12345" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Set up my business" }));
    });
    await vi.waitFor(() => expect(made()).toHaveLength(1));
    expect(JSON.parse(String(made()[0]!.body)).mobile).toBe("98480 12345");
  });

  it("is forgotten once the business is made", async () => {
    await submit({ [SIGNUP]: CREATED });
    await screen.findByRole("heading", { name: "Sri Sai Dental Care is set up" });
    expect(window.localStorage.getItem("whyb.last-place")).toBe('{"place":"dashboard"}');
  });
});
