import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import LeadSourcesPage from "@/app/c/[slug]/lead-sources/page";
import { ToastProvider } from "@/components/arc/toast";

import { LEAD_CALLING_ROUTES } from "./fixtures/leadCalling";
import { LEAD_FIELDS_CORE_ONLY } from "./fixtures/sharedReads";
import type { Me } from "@/lib/api/client";
import type {
  IngestActivityItem,
  LeadSource,
  MetaSetup,
} from "@/lib/api/leadSources";

import { deliveryProblem } from "@/lib/leadSourceRows";
import { problem, renderClientPage, stillLoading } from "./harness";
import { askedFor } from "./fixtures/dates";

/**
 * Lead sources — where leads arrive from, and the screen a client opens at exactly the
 * moment they are asking "is this thing even connected?".
 *
 * That question is what makes the failure modes here specific. Ranked by cost:
 *
 * 1. **"No deliveries yet" printed under a failed request.** The person reading it came
 *    to find out whether their form is reaching us. Told that nothing has arrived, they
 *    go and change a working integration — so a request that did not land must produce a
 *    refusal and no table at all.
 * 2. **Implying a source is connected or verified when nothing has been verified.** The
 *    Meta card hands over setup material; it has not spoken to Meta, cannot see the
 *    client's App Dashboard, and in this deployment cannot even read the answers a lead
 *    typed (`lead_retrieval_available: false`). Each of those must be stated where
 *    someone reads it BEFORE spending ad money, not inferred from a rejections column.
 * 3. **The verify token leaking into a URL or onto the screen unasked.** It is a
 *    credential — the endpoint is a POST for that reason alone — so it is masked until
 *    revealed, and the callback URL it sits beside must carry none of it.
 * 4. **A sample payload's phone number in a query string.** The dry-run body is the only
 *    place a number may travel (hard rule 6); the path carries a UUID and nothing else.
 */

const ACTIVITY_PATH = "/v1/lead-sources/activity?limit=50";
/** `ingest_no_phone` as the owner reads it (`leadSourceRows.deliveryProblem`). */
const NO_PHONE_SENTENCE = "No phone number came with this one, so there was no one to call.";
const SOURCES_PATH = "/v1/lead-sources";
const AGENTS_PATH = "/v1/agents";
/** One path, two verbs: the list is a GET and creation is a POST. */
const CREATE_PATH = "POST /v1/lead-sources";
/** A Meta source, so it appears in BOTH pickers (the Meta one filters to its kind). */
const SOURCE_ID = "018f3c00-0000-7000-8000-000000000001";
const FORM_SOURCE_ID = "018f3c00-0000-7000-8000-000000000002";
/** A SECOND Meta source, so the picker can move between two of the same kind. */
const SECOND_META_SOURCE_ID = "018f3c00-0000-7000-8000-000000000003";
const TEST_PATH = `/v1/lead-sources/${SOURCE_ID}/test`;
const META_PATH = `/v1/lead-sources/${SOURCE_ID}/meta/setup`;
const TOKEN = "verify-token-9f2c4a";

const ME: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["org:read", "org:manage", "leads:read"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

/** `staff`: sees the deliveries (`org:read`), may not act on the account (`org:manage`). */
const READ_ONLY_ME: Me = {
  ...ME,
  permissions: ["org:read", "leads:read"],
  role: "staff",
};

function delivery(over: Partial<IngestActivityItem> = {}): IngestActivityItem {
  return {
    source: "website_form",
    event: "lead.created",
    outcome: "accepted",
    deduplicated: 0,
    error: null,
    first_at: "2026-08-12T09:00:00Z",
    last_at: "2026-08-13T04:00:00Z",
    // The three the re-drive added. `event_key` is the sender's own reference (a
    // `leadgen_id` for Meta), `lead_source_id` is which source it arrived at, and
    // `recoverable` is the server's answer to "would the re-drive act on this row" —
    // all three asserted by "the leads we could not read" below.
    event_key: "lead.created:website_form",
    lead_source_id: FORM_SOURCE_ID,
    recoverable: false,
    ...over,
  };
}

function setup(over: Partial<MetaSetup> = {}): MetaSetup {
  return {
    callback_path: `/hooks/v1/ingest/meta/${SOURCE_ID}`,
    verify_token: TOKEN,
    subscribe_field: "leadgen",
    signature_header: "X-Hub-Signature-256",
    lead_retrieval_available: false,
    lead_retrieval_reason: "meta_access_token_missing",
    ...over,
  };
}

/** What one arrival's row says, found by its source inside the log: the cards above name the same sources. */
function arrivalRow(sourceLabelText: string): string {
  const row = within(screen.getByRole("list", { name: "Just arrived" })).getByText(sourceLabelText).closest("li");
  expect(row, `no row for ${sourceLabelText}`).not.toBeNull();
  return row!.textContent ?? "";
}

function leadSource(over: Partial<LeadSource> = {}): LeadSource {
  return {
    id: SOURCE_ID,
    source: "meta_lead_ads",
    ingest_path: `/hooks/v1/ingest/meta/${SOURCE_ID}`,
    caller: {
      agent_id: null,
      agent_name: null,
      chosen_by: null,
      called: true,
      follow_up_id: null,
      follow_up_name: null,
    },
    entry_kind: "signed",
    active: true,
    mapping: { phone: "phone_number" },
    secret_fingerprint: "a1b2c3d4",
    previous_secret_expires_at: null,
    consent_basis: "inquiry",
    created_at: "2026-08-01T09:00:00Z",
    updated_at: "2026-08-01T09:00:00Z",
    ...over,
  };
}

function sourceList(...items: LeadSource[]) {
  return { items, secret_header: "X-Ingest-Secret" };
}

/** The business's own lead details, which the field-name drawer suggests. */
const LEAD_FIELDS = {
  business_type: "restaurant",
  business_type_label: "Restaurant, cafe or caterer",
  core_fields: [{ key: "name", label: "Name", type: "text", required: false }],
  core_default_labels: { name: "Name" },
  need_key: "need",
  standard_fields: [],
  has_standard_set: true,
  starting_fields: [{ key: "party_size", label: "People", type: "number", required: false }],
  draft: null,
  can_draft: false,
  jobs: [],
};

async function renderPage(routes: Record<string, unknown> = {}, me: Me = ME) {
  const rendered = await renderClientPage(<LeadSourcesPage />, {
    "/v1/me": me,
    [ACTIVITY_PATH]: { items: [] },
    [SOURCES_PATH]: sourceList(
      leadSource(),
      leadSource({ id: FORM_SOURCE_ID, source: "website_form" }),
    ),
    [AGENTS_PATH]: [],
    "/v1/lead-fields": LEAD_FIELDS,
    ...LEAD_CALLING_ROUTES,
    ...routes,
  });
  await screen.findByText("When we call them");
  return rendered;
}

/**
 * A source's secondary actions live in its "⋯" menu since the round-2 redesign (they were
 * pickers and cards under the list). Rows are named "<kind> · added <day>", never by id.
 */
const ROW_NAME: Record<string, string> = {
  [SOURCE_ID]: "Meta Lead Ads.* · added 1 Aug",
  [SECOND_META_SOURCE_ID]: "Meta Lead Ads.* · added 2 Aug",
  [FORM_SOURCE_ID]: "Website form · added ",
};

async function chooseRowAction(rowId: string, item: string): Promise<void> {
  fireEvent.click(
    await screen.findByRole("button", {
      name: new RegExp(`^More actions for ${ROW_NAME[rowId] ?? ".* · added "}`),
    }),
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}

/** "Add a source" opens the create drawer. */
async function openAdd(): Promise<void> {
  fireEvent.click(await screen.findByRole("button", { name: /^Add (a|your first) source$/ }));
  await screen.findByRole("dialog");
}

describe("the delivery log", () => {
  it("says an enquiry from a person who asked to be forgotten was not saved, and why", () => {
    expect(deliveryProblem("ingest_person_erased")).toBe(
      "This person asked for their details to be deleted, so this was not saved.",
    );
  });

  it("refuses rather than reporting that nothing has arrived", async () => {
    // THE assertion on this screen. "No deliveries yet" is a statement about the
    // client's integration; a failed read is a statement about us, and the two must
    // never render as the same sentence.
    const { container } = await renderPage({
      [ACTIVITY_PATH]: problem(503, {
        title: "Service unavailable",
        detail: "We could not read the inbox.",
      }),
    });

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(container.textContent).not.toContain("Nothing to show yet");
    // …and no source is said to have sent nothing this week.
    expect(container.textContent).not.toContain("None this week");
  });

  it("says nothing has arrived only when the server said so", async () => {
    await renderPage({ [ACTIVITY_PATH]: { items: [] } });

    await screen.findByText(/Nothing to show yet/);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByText("This week").map((under) => under.previousElementSibling?.textContent)).toEqual(["0", "0"]);
  });

  it("shows a rejection with its reason, and absorbed retries as a count", async () => {
    const { container } = await renderPage({
      [ACTIVITY_PATH]: {
        items: [
          delivery({ outcome: "rejected", error: "ingest_no_phone" }),
          delivery({ source: "meta_lead_ads", deduplicated: 15 }),
        ],
      },
    });

    await screen.findByText(NO_PHONE_SENTENCE);
    expect(container.textContent).toContain("Turned away");
    // The count is the answer to "you got fifteen requests, why one call?".
    expect(arrivalRow("Meta Lead Ads (Facebook / Instagram)")).toContain("Sent again 15 times");
  });

  it("names a rejection in words, never by the code the server recorded", async () => {
    const { container } = await renderPage({
      [ACTIVITY_PATH]: {
        items: [
          delivery({ outcome: "rejected", error: "meta_page_token_invalid" }),
          delivery({ outcome: "rejected", error: "some_code_added_later" }),
        ],
      },
    });

    await screen.findByText(/Your Meta connection stopped working/);
    await screen.findByText("We could not use this one.");
    expect(container.textContent).not.toContain("meta_page_token_invalid");
    expect(container.textContent).not.toContain("some_code_added_later");
  });

  it("says nothing of being sent again where it was not", async () => {
    // "0 retries" reads like a problem someone should look into.
    await renderPage({ [ACTIVITY_PATH]: { items: [delivery()] } });

    await screen.findByText("lead.created:website_form");
    expect(arrivalRow("Website form")).not.toContain("Sent again");
  });

  /**
   * TWO ROWS THE SERVER CANNOT TELL APART STILL RENDER AS TWO ROWS.
   *
   * `ingest:{digest}` and `meta:{leadgen_id}` are different provider keyspaces that
   * `apps/api/ingest/routes.py` maps onto the same `lead_source_id` and the same source
   * name, and `IngestActivityItemOut` carries neither — so the console can be handed two
   * rows whose only visible identity is identical. The old key was exactly that identity,
   * and React's answer to duplicate keys is that children "may be duplicated and/or
   * omitted".
   *
   * The assertion is BOTH: no duplicate-key warning (which is the mechanism), and two
   * distinct rows on screen (which is what a client came to see). Asserting only the
   * warning would pass on a render that silently dropped one of them.
   */
  it("renders two deliveries the payload cannot tell apart, without a duplicate key", async () => {
    const warnings: unknown[][] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args) => {
      warnings.push(args);
    });
    try {
      const { container } = await renderPage({
        [ACTIVITY_PATH]: {
          items: [
            // Identical `lead_source_id` AND `event_key` — the collision the two
            // keyspaces produce — differing only in what the row is for.
            delivery({
              outcome: "rejected",
              error: "ingest_no_phone",
            }),
            delivery({ deduplicated: 15 }),
          ],
        },
      });

      await screen.findByText(NO_PHONE_SENTENCE);
      const log = screen.getByRole("list", { name: "Just arrived" });
      expect(within(log).getAllByRole("listitem")).toHaveLength(2);
      expect(container.textContent).toContain("15");
      expect(
        warnings.filter((w) => String(w[0]).includes("same key")),
        "React duplicate-key warnings — a warning nobody reads is how the next collision hides",
      ).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it("stays visible to a viewer who cannot act, because the read permission differs", async () => {
    // `/v1/lead-sources/activity` is on `org:read` precisely so a read-only support
    // session can still see whether a client's form is reaching us.
    await renderPage(
      { [ACTIVITY_PATH]: { items: [delivery()] } },
      READ_ONLY_ME,
    );
    await screen.findByText("lead.created:website_form");
  });
});

describe("the leads we could not read", () => {
  /**
   * The half of the re-drive that is not a route. A Meta lead we could not fetch is
   * recorded against its `leadgen_id` and Meta stops resending after ~36 hours; the
   * route that recovers it is worth nothing if nobody can find it, which is why the
   * gaps registry refused to ship the route alone.
   *
   * Three failure modes, in cost order: printing "nothing is waiting" over a read that
   * failed or has not returned (the reason someone gives up on leads that are sitting
   * right there); offering the button for a refusal the route will not act on; and
   * reporting a partial run as a whole one.
   */
  const REDRIVE_PATH = `/v1/lead-sources/${SOURCE_ID}/meta/redrive`;

  function stranded(
    over: Partial<IngestActivityItem> = {},
  ): IngestActivityItem {
    return delivery({
      source: "meta_lead_ads",
      lead_source_id: SOURCE_ID,
      event_key: "900000000000123",
      outcome: "rejected",
      error: "meta_page_token_not_configured",
      recoverable: true,
      ...over,
    });
  }

  async function pickMetaSource(routes: Record<string, unknown> = {}) {
    const rendered = await renderPage({ [META_PATH]: setup(), ...routes });
    await chooseRowAction(SOURCE_ID, "Meta setup and recovery");
    return rendered;
  }

  it("counts what is waiting for THIS source and offers to fetch it", async () => {
    const { calls } = await pickMetaSource({
      [ACTIVITY_PATH]: {
        items: [
          stranded(),
          stranded({ event_key: "900000000000124" }),
          // Another source's stranded lead: recoverable, and not this button's business.
          stranded({
            lead_source_id: FORM_SOURCE_ID,
            event_key: "900000000000125",
          }),
          // THIS source, and NOT recoverable — a verdict about the lead, which the
          // re-drive will not act on. Counting it would promise a recovery that comes
          // back "0 accepted", so it is in the fixture to make the flag load-bearing.
          stranded({
            event_key: "900000000000126",
            error: "meta_lead_had_no_answers",
            recoverable: false,
          }),
          // …and an ordinary accepted delivery for this source, which is not waiting
          // for anything at all.
          stranded({
            event_key: "900000000000127",
            outcome: "accepted",
            error: null,
            recoverable: false,
          }),
        ],
      },
      [`POST ${REDRIVE_PATH}`]: {
        candidates: 2,
        accepted: 2,
        duplicate: 0,
        refused: 0,
        deferred: 0,
      },
    });

    await screen.findByText("2 waiting.");
    fireEvent.click(
      screen.getByRole("button", { name: "Get them now" }),
    );

    await screen.findByText("2 of 2 recovered.");
    expect(
      calls.filter((c) => c.path === REDRIVE_PATH && c.method === "POST"),
    ).toHaveLength(1);
  });

  it("says nothing is waiting only when the server answered", async () => {
    await pickMetaSource({ [ACTIVITY_PATH]: { items: [delivery()] } });
    await screen.findByText("Nothing is waiting for this source.");
    expect(
      (
        screen.getByRole("button", {
          name: "Get them now",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("refuses rather than reporting that nothing is waiting, when the read failed", async () => {
    // The same rule the delivery log holds to, and it costs more here: told nothing is
    // waiting, a client stops looking for leads that are sitting in the inbox.
    await pickMetaSource({
      [ACTIVITY_PATH]: problem(503, { title: "Service unavailable" }),
    });

    // `findAllByRole`: the delivery log below refuses on the same failed read, so there
    // are two refusals on screen and exactly one of them is this block's.
    expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain(
      "Nothing is waiting for this source.",
    );
    expect(
      screen.queryByRole("button", { name: "Get them now" }),
    ).toBeNull();
  });

  it("shows a skeleton rather than a count while the read is still in flight", async () => {
    await pickMetaSource({
      [ACTIVITY_PATH]: stillLoading(),
    });

    await screen.findByText("People we recorded but could not read");
    expect(document.body.textContent).not.toContain(
      "Nothing is waiting for this source.",
    );
    expect(document.body.textContent).not.toContain("0 waiting");
    expect(
      screen.queryByRole("button", { name: "Get them now" }),
    ).toBeNull();
  });

  it("names every bucket, so a partial run does not read as a whole one", async () => {
    await pickMetaSource({
      [ACTIVITY_PATH]: {
        items: [stranded(), stranded({ event_key: "900000000000126" })],
      },
      [`POST ${REDRIVE_PATH}`]: {
        candidates: 2,
        accepted: 1,
        duplicate: 0,
        refused: 0,
        deferred: 1,
      },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Get them now" }),
    );

    await screen.findByText("1 of 2 recovered.");
    // The deferred one is the bucket with an action attached: press again shortly.
    expect(
      (await screen.findByText(/could not be fetched just now/)).textContent,
    ).toContain("Try again soon");
  });

  it("marks the recoverable row in the delivery log and leaves the others alone", async () => {
    await pickMetaSource({
      [ACTIVITY_PATH]: {
        items: [
          stranded(),
          // A verdict about the lead, not about our credentials: never offered.
          stranded({
            event_key: "900000000000127",
            error: "meta_lead_had_no_answers",
            recoverable: false,
          }),
        ],
      },
    });

    // The Meta lead id is rendered, which is what a client quotes to Meta support and
    // the only durable handle on a lead we never read.
    await screen.findByText("900000000000123");
    expect(document.body.textContent).toContain("900000000000127");
    expect(screen.getAllByText(/Can be fetched\. Use/)).toHaveLength(1);
  });

  it("is disabled for a viewer who lacks the permission the route requires", async () => {
    await renderPage(
      { [ACTIVITY_PATH]: { items: [stranded()] } },
      READ_ONLY_ME,
    );
    await chooseRowAction(SOURCE_ID, "Meta setup and recovery");

    await screen.findByText("1 waiting.");
    expect(
      (
        screen.getByRole("button", {
          name: "Get them now",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("clears the result when the picker moves to a different source", async () => {
    // "2 of 2 recovered" left standing under a different Page is not a stale number, it
    // is a statement about the wrong Page's leads — the same reason the setup card
    // resets its verify token on this change.
    await pickMetaSource({
      [ACTIVITY_PATH]: { items: [stranded()] },
      [SOURCES_PATH]: sourceList(
        leadSource(),
        leadSource({ id: SECOND_META_SOURCE_ID, source: "meta_lead_ads", created_at: "2026-08-02T09:00:00Z" }),
      ),
      // Opening the second source's drawer reads its setup too.
      [`/v1/lead-sources/${SECOND_META_SOURCE_ID}/meta/setup`]: setup(),
      [`POST ${REDRIVE_PATH}`]: {
        candidates: 1,
        accepted: 1,
        duplicate: 0,
        refused: 0,
        deferred: 0,
      },
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Get them now" }),
    );
    await screen.findByText("1 of 1 recovered.");

    // Close it and open a DIFFERENT Meta source: the result must not follow.
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await chooseRowAction(SECOND_META_SOURCE_ID, "Meta setup and recovery");

    await screen.findByText("Nothing is waiting for this source.");
    expect(document.body.textContent).not.toContain("recovered.");
  });

  it("renders a refusal, not a result, when the re-drive itself fails", async () => {
    await pickMetaSource({
      [ACTIVITY_PATH]: { items: [stranded()] },
      [`POST ${REDRIVE_PATH}`]: problem(404, {
        title: "Lead source not found",
      }),
    });

    fireEvent.click(
      await screen.findByRole("button", { name: "Get them now" }),
    );

    await screen.findByRole("alert");
    expect(document.body.textContent).not.toContain("recovered.");
  });
});

describe("what the screen claims about a connection", () => {
  async function showSetup(over: Partial<MetaSetup> = {}) {
    const rendered = await renderPage({ [META_PATH]: setup(over) });
    await chooseRowAction(SOURCE_ID, "Meta setup and recovery");
    return rendered;
  }

  it("says the setup details are not evidence that anything is connected", async () => {
    await showSetup();

    await screen.findByText(/Showing these details does not connect anything/);
    expect(document.body.textContent).toContain("Just arrived");
  });

  it("states the retrieval gap BEFORE the credentials, and says the server's reason in words", async () => {
    // `lead_retrieval_available: false` means a verified delivery is recorded and then
    // refused: we cannot read what the person typed. Someone about to point ad spend at
    // this has to read it first, not discover it from a column of rejections.
    await showSetup();

    await screen.findByText(/Their answers are not collected yet/);
    expect(document.body.textContent).toContain("Your Facebook Page is not ready yet.");
    expect(document.body.textContent).not.toContain(
      "Their answers will be collected.",
    );
  });

  it("does not print the retrieval warning when the deployment can retrieve", async () => {
    await showSetup({
      lead_retrieval_available: true,
      lead_retrieval_reason: null,
    });

    await screen.findByText("Their answers will be collected.");
    expect(document.body.textContent).not.toContain(
      "lead answers are not collected yet",
    );
    // Still not a claim that anything is wired up — that remains the inbox's job.
    expect(document.body.textContent).toContain(
      "Showing these details does not connect anything",
    );
  });

  it("keeps the verify token hidden until asked, and out of every URL", async () => {
    const { calls } = await showSetup();

    await screen.findByText("Verify token");
    // Masked on arrival: a credential on screen by default is a credential in every
    // screen-share and every screenshot attached to a support ticket.
    expect(document.body.textContent).not.toContain(TOKEN);

    fireEvent.click(screen.getByRole("button", { name: "Reveal" }));
    expect(document.body.textContent).toContain(TOKEN);

    // The callback URL is displayable precisely because it carries no secret — the token
    // goes in Meta's own field. If it ever ends up in the URL it is published in the
    // access log of every hop between Meta and us.
    expect(
      within(screen.getByRole("dialog")).getByText(/\/hooks\/v1\/ingest\/meta\//).textContent,
    ).not.toContain(TOKEN);
    for (const call of calls) {
      expect(
        call.url,
        `${call.method} ${call.path} carries the verify token`,
      ).not.toContain(TOKEN);
    }
  });
});

describe("the dry run", () => {
  async function runTest(answer: unknown) {
    const rendered = await renderPage({ [TEST_PATH]: answer });
    // One press: the drawer opens and sends this source's own sample.
    fireEvent.click(
      screen.getByRole("button", {
        name: /^Send a test to Meta Lead Ads.* · added /,
      }),
    );
    return rendered;
  }

  it("sends the sample in the body — the path carries the source id and nothing else", async () => {
    // The sample holds a phone number, and sooner or later it holds a real one: a client
    // debugging a live form pastes the payload that actually arrived. A number in a query
    // string lands in access logs, proxies and browser history (hard rule 6).
    const { calls } = await runTest({
      would_call: true,
      steps: [
        {
          step: "phone_number",
          ok: true,
          detail: "Found a dialable Indian number.",
        },
      ],
    });

    await screen.findByText("They would be called right now.");
    const posted = calls.filter((c) => c.path === TEST_PATH);
    expect(posted).toHaveLength(1);
    expect(posted[0].method).toBe("POST");
    expect(posted[0].body).toContain("9876543210");
    for (const call of calls) {
      expect(
        call.url,
        `${call.method} ${call.path} carries the sample number`,
      ).not.toContain("9876543210");
    }
  });

  it("does not say a call would be placed when the gate said it would not", async () => {
    await runTest({
      would_call: false,
      steps: [
        {
          step: "compliance_gate",
          ok: false,
          detail: "This number is on the do-not-call list.",
          rule: "dnc",
        },
      ],
    });

    await screen.findByText(
      "They would not be called right now.",
    );
    expect(document.body.textContent).not.toContain("would get a call");
    // The sentence says what to fix; the rule's own name is ours.
    expect(document.body.textContent).toContain("do-not-call list");
    expect(document.body.textContent).not.toContain("dnc");
    // …and the verdict is scoped to now: the gate re-reads the list at the real dial.
    expect(document.body.textContent).toContain("A real one is checked again.");
  });

  it("does not send anything when the sample is not valid JSON", async () => {
    const { calls } = await runTest({ would_call: true, steps: [] });
    await screen.findByText("They would be called right now.");

    fireEvent.change(screen.getByLabelText("The whole sample"), {
      target: { value: "{ phone_number: " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run again" }));

    await screen.findByText(/This sample cannot be read/);
    // Only the opening run went out; the broken sample never left the page.
    expect(calls.filter((c) => c.path === TEST_PATH)).toHaveLength(1);
  });

  it("shapes the sample from the source's own field names", async () => {
    const { calls } = await runTest({ would_call: true, steps: [] });
    await screen.findByText("They would be called right now.");
    const body = JSON.parse(calls.find((c) => c.path === TEST_PATH)?.body ?? "{}");
    // The fixture maps phone to `phone_number`; an unmapped name falls back to `name`.
    expect(body.payload).toEqual({ phone_number: "9876543210", name: "Priya" });
  });

  it("lets the phone and the name be changed without touching the code", async () => {
    const { calls } = await runTest({ would_call: true, steps: [] });
    await screen.findByText("They would be called right now.");
    const drawer = within(screen.getByRole("dialog"));

    fireEvent.change(drawer.getByLabelText("Phone"), { target: { value: "9000000001" } });
    // A verdict on the old number is no verdict on the new one.
    expect(screen.queryByText("They would be called right now.")).toBeNull();
    fireEvent.click(drawer.getByRole("button", { name: "Run again" }));

    await screen.findByText("They would be called right now.");
    const sent = calls.filter((c) => c.path === TEST_PATH).at(-1);
    expect(JSON.parse(sent?.body ?? "{}").payload).toEqual({ phone_number: "9000000001", name: "Priya" });
  });

  it("renders a refusal, not a verdict, when the dry run itself fails", async () => {
    await runTest(
      problem(404, {
        title: "Lead source not found",
        detail: "No such lead source.",
      }),
    );

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(document.body.textContent).not.toContain("would get a call");
    expect(document.body.textContent).not.toContain("would not get a call");
  });

  /**
   * A VERDICT IS ABOUT THE INPUTS IT WAS RUN ON, and this card had no way of saying so.
   *
   * `/do-not-call` already makes this call in as many words — "a stale verdict beside a
   * changed number is worse than no verdict" — and clears its answer on every keystroke
   * in the number field. This card is the same shape and did not: the result stayed
   * under an edited payload and, worse, under a DIFFERENT lead source, where "WOULD get
   * a call" is a specific and confident claim about a request nobody made. Editing the
   * sample and re-reading the ticks is the whole workflow this card exists for, so the
   * stale state is not an edge case, it is the second thing anybody does with it.
   */
  it("retracts the verdict when the payload it was about is edited", async () => {
    await runTest({
      would_call: true,
      steps: [
        {
          step: "phone_number",
          ok: true,
          detail: "Found a dialable Indian number.",
        },
      ],
    });
    await screen.findByText("They would be called right now.");

    fireEvent.change(screen.getByLabelText("The whole sample"), {
      target: { value: '{"phone_number":"9000000000"}' },
    });

    expect(document.body.textContent).not.toContain("would get a call");
  });

  it("retracts the verdict when the test is closed", async () => {
    await runTest({
      would_call: true,
      steps: [
        {
          step: "phone_number",
          ok: true,
          detail: "Found a dialable Indian number.",
        },
      ],
    });
    await screen.findByText("They would be called right now.");

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));

    expect(document.body.textContent).not.toContain("would get a call");
  });

  it("retracts a REFUSAL on edit too — it is a verdict about that sample as well", async () => {
    await runTest(problem(422, { title: "That sample has no phone number." }));
    expect(await screen.findByRole("alert")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("The whole sample"), {
      target: { value: '{"phone_number":"9000000000"}' },
    });

    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("controls are gated on the permission their route requires", () => {
  it("disables the org:manage controls for a viewer who lacks it, and says so once", async () => {
    const { container, calls } = await renderPage({ [META_PATH]: setup() }, READ_ONLY_ME);

    // One sentence for the whole screen. Since the calling plan joined it (D-716) the same
    // org:manage refusal covers the plan, the held leads and the sources, so it names both.
    const refusal =
      "Only an account owner can change how people are called or add a source.";
    expect(container.textContent).toContain(refusal);
    expect(container.textContent!.split(refusal)).toHaveLength(2);
    for (const button of screen.getAllByRole("button", { name: /Send a test to/ })) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
    // The Meta drawer still opens (its recovery count is a read), but the setup read is an
    // org:manage route and is not made.
    await chooseRowAction(SOURCE_ID, "Meta setup and recovery");
    await screen.findByRole("dialog");
    expect(calls.filter((c) => c.path === META_PATH)).toHaveLength(0);
    expect(screen.queryByText("Verify token")).toBeNull();
  });

  it("enables them for an owner, so the disabled state is the permission and not the form", async () => {
    await renderPage({ [META_PATH]: setup() });

    for (const button of screen.getAllByRole("button", { name: /Send a test to/ })) {
      expect((button as HTMLButtonElement).disabled).toBe(false);
    }
    await chooseRowAction(SOURCE_ID, "Meta setup and recovery");
    await screen.findByText("Verify token");
  });

  it("renders no heading of its own — the shell already prints the page title", async () => {
    const { container } = await renderPage();
    expect(container.querySelector("h1")).toBeNull();
  });
});

/**
 * Provisioning (the card that ended out-of-band SQL). Ranked by what a wrong render
 * costs:
 *
 * 1. **"No sources yet" under a failed read.** Worse here than on the delivery log:
 *    a client who believes they have none creates a second source for a form that is
 *    already wired up, ends up with two secrets for one form, and leads start landing on
 *    whichever they pasted last.
 * 2. **A secret shown twice, or not at all.** The create/rotate response is the only
 *    place the plaintext exists outside the database. It has to be on screen once, with
 *    the header and address that make it usable, and it must never come back from the
 *    list.
 * 3. **A rotation with no deadline.** "Rotated" reads as "the old key is dead" to one
 *    client and "nothing changed" to another; only the date produces the right
 *    behaviour, and the row has to keep saying it until the window closes.
 */
describe("provisioning a lead source", () => {
  const CREATED = {
    id: "018f3c00-0000-7000-8000-0000000000aa",
    source: "website_form",
    ingest_path: "/hooks/v1/ingest/018f3c00-0000-7000-8000-0000000000aa",
    secret: "s3cr3t-shown-once-abcdefghijklmnop",
    secret_header: "X-Ingest-Secret",
  };

  it("refuses rather than reporting that the account has no lead sources", async () => {
    const { container } = await renderPage({
      [SOURCES_PATH]: problem(503, {
        title: "Service unavailable",
        detail: "We could not read your lead sources.",
      }),
    });

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(container.textContent).not.toContain("None yet");
    // The refusal is the server's own words; the old picker's "could not load" option
    // went with the picker.
    expect(container.textContent).toContain("We could not read your lead sources.");
  });

  it("says the account has none only when the server said so", async () => {
    await renderPage({ [SOURCES_PATH]: sourceList() });
    await screen.findByText("None yet");
    expect(screen.queryByText("Your sources")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a fingerprint in the list and never a secret", async () => {
    const { container } = await renderPage();
    fireEvent.click((await screen.findAllByRole("button", { name: /^Address of/ }))[0]!);
    expect((await screen.findByRole("dialog", { name: /^Address of/ })).textContent).toContain("a1b2c3d4");
    // The list response has no secret field at all; this pins the screen to that.
    expect(container.textContent).not.toContain("Copy this secret now");
  });

  it("disables every provisioning control for a viewer without org:manage", async () => {
    await renderPage({}, READ_ONLY_ME);
    expect(
      ((await screen.findByRole("button", { name: /^Add (a|your first) source$/ })) as HTMLButtonElement).disabled,
    ).toBe(true);
    for (const toggle of screen.getAllByRole("switch")) {
      expect((toggle as HTMLInputElement).disabled).toBe(true);
    }
    fireEvent.click(
      screen.getByRole("button", {
        name: /^More actions for Meta Lead Ads.* · added /,
      }),
    );
    const rotate = await screen.findByRole("menuitem", { name: /Issue a new secret/ });
    expect(rotate.getAttribute("aria-disabled")).toBe("true");
  });

  it("keeps saying the old secret works until the deadline the server gave", async () => {
    // The row, not just the banner: a client who dismissed the banner or came back
    // tomorrow still has to be able to find out whether they are inside the window.
    const { container } = await renderPage({
      [SOURCES_PATH]: sourceList(
        leadSource({ previous_secret_expires_at: "2026-08-14T05:30:00Z" }),
      ),
    });
    await screen.findByText(/Old secret works until/);
    expect(container.textContent).not.toContain("stopped working immediately");
  });

  it("keeps the rotation form and the pasted App Secret when the rotation is refused", async () => {
    // The form used to close and clear itself the moment it was submitted, so a refused
    // rotation left the refusal on screen and the secret the client had just copied out
    // of Meta gone — they had to reopen the form and fetch it again.
    await renderPage({
      [`POST /v1/lead-sources/${SOURCE_ID}/rotate-secret`]: problem(422, {
        title: "Secret not accepted",
        detail: "That App Secret did not verify against Meta.",
      }),
    });
    await chooseRowAction(SOURCE_ID, "Issue a new secret");
    fireEvent.change(screen.getByLabelText("New Meta App Secret"), {
      target: { value: "meta-app-secret-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Issue new secret" }));

    expect(await screen.findByText("That App Secret did not verify against Meta.")).toBeTruthy();
    expect((screen.getByLabelText("New Meta App Secret") as HTMLInputElement).value).toBe(
      "meta-app-secret-123",
    );
  });

  it("closes the rotation form once the new secret is issued", async () => {
    await renderPage({
      [`POST /v1/lead-sources/${SOURCE_ID}/rotate-secret`]: {
        secret: "new-secret-abcdefghijklmnop",
        secret_header: "X-Ingest-Secret",
        previous_secret_expires_at: "2026-08-14T05:30:00Z",
      },
    });
    await chooseRowAction(SOURCE_ID, "Issue a new secret");
    fireEvent.change(screen.getByLabelText("New Meta App Secret"), {
      target: { value: "meta-app-secret-123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Issue new secret" }));

    expect(await screen.findByText(/Copy this secret now/)).toBeTruthy();
    expect(screen.queryByLabelText("New Meta App Secret")).toBeNull();
  });

  it("offers the immediate revocation named for what it costs", async () => {
    // A "0 minutes" option reads as tidiest and drops every lead submitted while the
    // client updates their form. The label has to say what it is for.
    await renderPage();
    await chooseRowAction(SOURCE_ID, "Issue a new secret");
    const options = screen.getByLabelText(
      "How long the old secret keeps working",
    );
    expect(options.textContent).toContain(
      "Stop it now, someone else has it",
    );
    expect(options.textContent).toContain("1 hour (recommended)");
  });

  it("asks for the Meta App Secret only for a Meta source, and requires it", async () => {
    await renderPage();
    await openAdd();
    // A website form: we mint, so there is nothing to ask for.
    expect(screen.queryByLabelText("Meta App Secret")).toBeNull();
    expect(
      (
        screen.getByRole("button", {
          name: "Save source",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);

    fireEvent.click(screen.getByRole("radio", { name: /Meta Lead Ads/ }));
    const secret = screen.getByLabelText("Meta App Secret");
    expect(secret).toBeTruthy();
    // Meta signs with a secret only the client holds, so the form cannot be submitted
    // without it — the server would answer `app_secret_required`. The button is LIVE and
    // the press is answered in words: a control that goes dead with no sentence beside it
    // is the refusal that explains nothing.
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));
    expect(await screen.findByText("Paste your Meta App Secret.")).toBeTruthy();
    expect(secret.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(secret);
  });

  it("cannot be sent again once the server has said this person may not", async () => {
    await renderPage({
      [SOURCES_PATH]: sourceList(),
      [CREATE_PATH]: problem(403, { title: "Forbidden", detail: "Only an account owner can do this." }),
    });
    await openAdd();
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));
    expect(await screen.findByText("Only an account owner can do this.")).toBeTruthy();
    expect(screen.getAllByRole<HTMLButtonElement>("button").find((button) => button.type === "submit")?.disabled).toBe(true);
  });

  it("sends only the field mappings the client filled in", async () => {
    const { calls } = await renderPage({
      [SOURCES_PATH]: sourceList(),
      [CREATE_PATH]: CREATED,
    });
    await openAdd();
    fireEvent.change(screen.getByLabelText("Your form's phone field name"), {
      target: { value: "phone_number" },
    });
    // A blank field is "we do not map this one", not a mapping to an empty name — the
    // server refuses those with `mapping_blank_field`.
    fireEvent.change(screen.getByLabelText("Your form's name field name"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));

    await screen.findByText(
      "Copy this secret now. We will not show it again.",
    );
    const posted = calls.filter(
      (c) => c.path === SOURCES_PATH && c.method === "POST",
    );
    expect(posted).toHaveLength(1);
    const body = JSON.parse(posted[0].body ?? "{}");
    expect(body.mapping).toEqual({ phone: "phone_number" });
    expect(body.app_secret).toBeUndefined();
  });

  it("shows the minted secret once, with its header and address", async () => {
    await renderPage({
      [SOURCES_PATH]: sourceList(),
      [CREATE_PATH]: CREATED,
    });
    await openAdd();
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));
    // The drawer renders in a portal, so read the document rather than the page root.
    const container = document.body;

    await screen.findByText(
      "Copy this secret now. We will not show it again.",
    );
    expect(container.textContent).toContain(CREATED.secret);
    expect(container.textContent).toContain("X-Ingest-Secret");
    expect(container.textContent).toContain(CREATED.ingest_path);

    // Dismissed means gone: nothing on this screen can fetch it again.
    fireEvent.click(screen.getByRole("button", { name: "I\u2019ve saved it" }));
    expect(container.textContent).not.toContain(CREATED.secret);
  });

  it("leads on to the new source's row once its secret is saved, where a test lead is sent", async () => {
    let made = false;
    await renderPage({
      [SOURCES_PATH]: () => (made ? sourceList(leadSource({ id: FORM_SOURCE_ID, source: "website_form" })) : sourceList()),
      [CREATE_PATH]: () => {
        made = true;
        return { ...CREATED, id: FORM_SOURCE_ID };
      },
    });
    await openAdd();
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));
    fireEvent.click(await screen.findByRole("button", { name: "I\u2019ve saved it" }));
    const row = (await screen.findByRole("button", { name: /^Send a test to / })).closest("li");
    await waitFor(() => expect(row?.contains(document.activeElement)).toBe(true));
  });

  it("reads a Meta form by Meta's own field names, and asks for the consent question openly", async () => {
    // Told to read "phone", a Meta source refuses every lead: Meta sends "phone_number".
    const { calls } = await renderPage({
      [SOURCES_PATH]: sourceList(),
      [CREATE_PATH]: { ...CREATED, id: SOURCE_ID, source: "meta_lead_ads" },
    });
    await openAdd();
    fireEvent.click(screen.getByRole("radio", { name: /Meta Lead Ads/ }));
    screen.getByText("Without it, people are saved but never called.");
    fireEvent.change(screen.getByLabelText(/Consent question/), { target: { value: "may_we_call_you" } });
    fireEvent.change(screen.getByLabelText("Meta App Secret"), { target: { value: "meta-app-secret-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));
    await screen.findByRole("button", { name: "Finish Meta set-up" });
    const posted = calls.find((c) => c.path === SOURCES_PATH && c.method === "POST");
    expect(JSON.parse(posted?.body ?? "{}").mapping).toEqual({
      phone: "phone_number",
      name: "full_name",
      consent_field: "may_we_call_you",
    });
  });

  it("says a Meta source with no consent question calls nobody, and opens its fields", async () => {
    const caller: LeadSource["caller"] = {
      agent_id: "a1",
      agent_name: "Asha",
      chosen_by: null,
      called: true,
      follow_up_id: "f1",
      follow_up_name: "Call new leads",
    };
    await renderPage({ [SOURCES_PATH]: sourceList(leadSource({ caller })) });
    expect(screen.getAllByText("Saved, not called").length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: /^Name the consent question/ })[0]!);
    expect(await screen.findByLabelText("Permission to call")).toBeTruthy();
  });

  it("goes on to the Meta steps from the secret, so the source is not left half set up", async () => {
    // The list read again after the create holds the new source.
    await renderPage({
      [CREATE_PATH]: { ...CREATED, id: SOURCE_ID, source: "meta_lead_ads" },
      [META_PATH]: setup(),
    });
    await openAdd();
    fireEvent.click(screen.getByRole("radio", { name: /Meta Lead Ads/ }));
    fireEvent.change(screen.getByLabelText("Meta App Secret"), { target: { value: "meta-app-secret-123" } });
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));
    fireEvent.click(await screen.findByRole("button", { name: "Finish Meta set-up" }));
    expect(await screen.findByRole("dialog", { name: /Meta/ })).toBeTruthy();
    expect(document.body.textContent).not.toContain(CREATED.secret);
  });

  it("asks before the secret is closed uncopied, and closes at once after a copy", async () => {
    await renderPage({ [SOURCES_PATH]: sourceList(), [CREATE_PATH]: CREATED });
    await openAdd();
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));
    await screen.findByText("Copy this secret now. We will not show it again.");
    const cross = () => within(screen.getByRole("dialog")).getByRole("button", { name: "Close" });

    fireEvent.click(cross());
    expect(screen.getByRole("alert").textContent).toContain("Nothing is copied yet");
    expect(document.body.textContent).toContain(CREATED.secret);

    fireEvent.click(screen.getByRole("button", { name: "Keep open" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy secret" }));
    fireEvent.click(cross());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

/** Who calls a source's new leads: the "Call new leads" Follow-up decides, the row says so. */
describe("who calls a source's new leads", () => {
  const FOLLOW_UP_ID = "018f3c00-0000-7000-8000-0000000000f1";

  it("names the agent and links to the Follow-up that chooses it", async () => {
    const { container } = await renderPage({
      [SOURCES_PATH]: sourceList(
        leadSource({
          mapping: { phone: "phone_number", consent_field: "may_we_call_you" },
          caller: {
            agent_id: "a1",
            agent_name: "Riya",
            chosen_by: "follow_up",
            called: true,
            follow_up_id: FOLLOW_UP_ID,
            follow_up_name: "Call new leads",
          },
        }),
      ),
    });
    await screen.findAllByText("Riya");
    const links = screen.getAllByRole("link", { name: /^Change: who calls leads from/ });
    expect(links[0]?.getAttribute("href")).toContain(`/follow-ups/${FOLLOW_UP_ID}`);
    expect(container.textContent).not.toContain("Saved, not called");
  });

  it("says leads are saved, not called, when Call new leads is off", async () => {
    await renderPage({
      [SOURCES_PATH]: sourceList(
        leadSource({
          caller: {
            agent_id: "a1",
            agent_name: "Riya",
            chosen_by: "account",
            called: false,
            follow_up_id: FOLLOW_UP_ID,
            follow_up_name: "Call new leads",
          },
        }),
      ),
    });
    // A receiving source that nobody calls says so in words (L3-13).
    await screen.findAllByText("Nobody calls them");
    const links = screen.getAllByRole("link", { name: /^Switch on calling: who calls leads from/ });
    expect(links[0]?.getAttribute("href")).toContain(`/follow-ups/${FOLLOW_UP_ID}`);
  });

  it("asks for an agent when nobody can call", async () => {
    await renderPage({ [SOURCES_PATH]: sourceList(leadSource()) });
    await screen.findAllByText("Nobody calls them");
    const links = screen.getAllByRole("link", { name: /^Choose an agent: who calls leads from/ });
    expect(links[0]?.getAttribute("href")).toMatch(/\/follow-ups$/);
  });
});

/** Changing a source's field names after it was made (D-893 L2). */
describe("the fields a lead source reads", () => {
  const MAPPING_PATH = `PUT /v1/lead-sources/${FORM_SOURCE_ID}/mapping`;

  it("opens on what the source reads now and saves the whole mapping", async () => {
    const { calls } = await renderPage({
      [SOURCES_PATH]: sourceList(
        leadSource({
          id: FORM_SOURCE_ID,
          source: "website_form",
          mapping: { phone: "mobile", budget: "Budget (Rs)" },
        }),
      ),
      [MAPPING_PATH]: { id: FORM_SOURCE_ID, mapping: {} },
    });
    await chooseRowAction(FORM_SOURCE_ID, "Change field names");

    expect((screen.getByLabelText("Phone") as HTMLInputElement).value).toBe("mobile");
    expect(
      (screen.getByLabelText("Detail 1: Your form's name") as HTMLInputElement).value,
    ).toBe("Budget (Rs)");
    // Our name is suggested from the business's own lead details.
    const ours = screen.getByLabelText("Detail 1: Our name") as HTMLInputElement;
    await vi.waitFor(() =>
      expect(ours.list?.querySelector('option[value="party_size"]')?.textContent).toBe("People"),
    );
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "full_name" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));

    const put = await vi.waitFor(() => {
      const found = calls.find((c) => c.method === "PUT");
      if (!found) throw new Error("nothing was saved");
      return found;
    });
    expect(JSON.parse(put.body ?? "{}")).toEqual({
      mapping: { phone: "mobile", name: "full_name", budget: "Budget (Rs)" },
    });
  });

  it("gives one of this business's own lead details as the example name", async () => {
    const own = { type: "text" as const, required: false, reason: "", enum_values: null };
    await renderPage({
      [SOURCES_PATH]: sourceList(
        leadSource({ id: FORM_SOURCE_ID, source: "website_form", mapping: { phone: "mobile", extra: "Extra" } }),
      ),
      "/v1/lead-fields": {
        ...LEAD_FIELDS_CORE_ONLY,
        core_fields: [{ ...own, key: "name", label: "Name" }],
        starting_fields: [
          { ...own, key: "name", label: "Name" },
          { ...own, key: "preferred_time", label: "Preferred time" },
        ],
      },
    });
    await chooseRowAction(FORM_SOURCE_ID, "Change field names");
    expect(
      await screen.findByPlaceholderText("preferred_time"),
    ).toBeTruthy();
  });

  it("says it saved once the drawer has closed", async () => {
    await renderClientPage(<ToastProvider><LeadSourcesPage /></ToastProvider>, {
      "/v1/me": ME,
      [ACTIVITY_PATH]: { items: [] },
      [SOURCES_PATH]: sourceList(leadSource({ id: FORM_SOURCE_ID, source: "website_form", mapping: { phone: "mobile" } })),
      [AGENTS_PATH]: [],
      "/v1/lead-fields": LEAD_FIELDS,
      ...LEAD_CALLING_ROUTES,
      [MAPPING_PATH]: { id: FORM_SOURCE_ID, mapping: {} },
    });
    await screen.findByText("Your sources");
    await chooseRowAction(FORM_SOURCE_ID, "Change field names");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "full_name" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull());
    expect(await screen.findByRole("group", { name: /Saved/ })).toBeTruthy();
  });

  it("says the phone is needed before the click, not after", async () => {
    await renderPage({
      [SOURCES_PATH]: sourceList(leadSource({ id: FORM_SOURCE_ID, source: "website_form" })),
    });
    await chooseRowAction(FORM_SOURCE_ID, "Change field names");
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "full_name" } });

    expect(await screen.findByText(/Name the phone field too/)).toBeTruthy();
    expect((within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps the drawer open with the server's words when the save is refused", async () => {
    await renderPage({
      [SOURCES_PATH]: sourceList(leadSource({ id: FORM_SOURCE_ID, source: "website_form" })),
      [MAPPING_PATH]: problem(422, {
        title: "Too many details",
        detail: "A lead source can have at most 50 details.",
      }),
    });
    await chooseRowAction(FORM_SOURCE_ID, "Change field names");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("A lead source can have at most 50 details.")).toBeTruthy();
    expect(screen.getByLabelText("Phone")).toBeTruthy();
  });
});

/**
 * Portals and CRMs that push to an address (D-942). They cannot add our header, so the
 * secret is IN the address, shown once; the form asks nothing about field names because
 * the server holds each sender's preset.
 */
describe("a portal or CRM that pushes to an address", () => {
  const PUSH_ID = "018f3c00-0000-7000-8000-0000000000bb";
  const PUSHED = {
    id: PUSH_ID,
    source: "indiamart",
    ingest_path: `/hooks/v1/ingest/push/${PUSH_ID}`,
    secret: "push-secret-shown-once-abcdefgh",
    secret_header: "X-Ingest-Secret",
    push_path: `/hooks/v1/ingest/push/${PUSH_ID}?token=push-secret-shown-once-abcdefgh`,
  };

  async function addPush(kind: string, created: Record<string, unknown>) {
    const rendered = await renderPage({ [SOURCES_PATH]: sourceList(), [CREATE_PATH]: created });
    await openAdd();
    fireEvent.click(screen.getByRole("radio", { name: /Portal or CRM/ }));
    fireEvent.change(screen.getByLabelText("Portal or CRM"), { target: { value: kind } });
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));
    await screen.findByText("Copy this address now. We will not show it again.");
    return rendered;
  }

  it("sends no field names and shows one address with IndiaMART's steps", async () => {
    const { calls } = await addPush("indiamart", PUSHED);
    const posted = calls.filter((c) => c.path === SOURCES_PATH && c.method === "POST");
    expect(JSON.parse(posted[0].body ?? "{}")).toMatchObject({ source: "indiamart", mapping: {} });
    expect(document.body.textContent).toContain(PUSHED.push_path);
    expect(document.body.textContent).toContain("Lead Manager");
    // One thing to copy: the header is not part of a portal's set-up.
    expect(document.body.textContent).not.toContain("X-Ingest-Secret");
  });

  it("tells a 99acres client to send the address to their account manager", async () => {
    await addPush("99acres", { ...PUSHED, source: "99acres" });
    expect(document.body.textContent).toContain(
      "Send this address to your 99acres account manager.",
    );
    expect(screen.getByRole("button", { name: "Copy message for account manager" })).toBeTruthy();
  });

  it("offers no bare address to copy and names the rotation for what it gives", async () => {
    await renderPage({
      [SOURCES_PATH]: sourceList(
        leadSource({ id: PUSH_ID, source: "indiamart", ingest_path: PUSHED.ingest_path }),
      ),
    });
    expect(screen.queryByRole("button", { name: /Copy the address for IndiaMART/ })).toBeNull();
    fireEvent.click(
      await screen.findByRole("button", {
        name: /^More actions for IndiaMART · added /,
      }),
    );
    expect(await screen.findByRole("menuitem", { name: "Issue a new address" })).toBeTruthy();
  });

  it("asks what the form is only where the account calls its people: a campaign keeps to its seven days", async () => {
    await renderPage({
      [SOURCES_PATH]: sourceList(
        leadSource({ id: PUSH_ID, source: "website_form", campaign_id: "c1", campaign_name: "Farm visits", campaign_status: "running" }),
      ),
    });
    await chooseRowAction(PUSH_ID, "Change field names");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Phone")).toBeTruthy();
    expect(within(dialog).queryByText("What this form is")).toBeNull();
  });

  it.each(["indiamart", "leadsquared"] as const)(
    "%s: no field names to change, only what the leads are, and the preset is never written",
    async (kind) => {
      const { calls } = await renderPage({
        [SOURCES_PATH]: sourceList(
          leadSource({ id: PUSH_ID, source: kind, ingest_path: PUSHED.ingest_path, consent_basis: "inquiry" }),
        ),
        [`PUT /v1/lead-sources/${PUSH_ID}/consent-basis`]: { id: PUSH_ID, consent_basis: "application" },
      });
      await chooseRowAction(PUSH_ID, "Who they are");
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("Fields are read automatically.")).toBeTruthy();
      expect(within(dialog).queryByLabelText("Phone")).toBeNull();
      expect(within(dialog).queryByText("Other details")).toBeNull();

      fireEvent.click(within(dialog).getByRole("radio", { name: /An application/ }));
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      await vi.waitFor(() => {
        if (!calls.some((c) => c.path.endsWith("/consent-basis"))) throw new Error("basis not saved");
      });
      expect(calls.some((c) => c.path.endsWith("/mapping"))).toBe(false);
    },
  );

  it.each(["99acres", "magicbricks", "housing"] as const)(
    "%s: keeps the field names, for an account manager who sends other ones",
    async (kind) => {
      await renderPage({
        [SOURCES_PATH]: sourceList(
          leadSource({ id: PUSH_ID, source: kind, ingest_path: PUSHED.ingest_path, mapping: { phone: "mobile" } }),
        ),
      });
      await chooseRowAction(
        PUSH_ID,
        "Adjust field names (if your manager sends others)",
      );
      const dialog = await screen.findByRole("dialog");
      expect((within(dialog).getByLabelText("Phone") as HTMLInputElement).value).toBe("mobile");
      expect(within(dialog).queryByText("Fields are read automatically.")).toBeNull();
    },
  );
});

describe("Call new leads, as Sources and hours shows it", () => {
  const calling = (status: "paused" | "off") => ({
    "/v1/lead-calling": {
      ...LEAD_CALLING_ROUTES["/v1/lead-calling"],
      new_leads_follow_up: { id: "00000000-0000-7000-8000-000000000001", name: "Call new leads", status },
    },
  });

  it("says a paused Call new leads is paused, not off, and links to turning it back on", async () => {
    await renderPage(calling("paused"));
    expect(await screen.findByText("Call new leads is paused")).toBeTruthy();
    expect(screen.queryByText("Call new leads is off")).toBeNull();
    expect(screen.getByRole("link", { name: "Switch it back on" }).getAttribute("href")).toContain(
      "/follow-ups/00000000-0000-7000-8000-000000000001",
    );
  });

  it("says a turned-off one is off", async () => {
    await renderPage(calling("off"));
    expect(await screen.findByText("Call new leads is off")).toBeTruthy();
  });
});

const openHours = () => fireEvent.click(screen.getByRole("button", { name: "Change when we call" }));

describe("a calling plan that did not load", () => {
  it("offers Try again, and shows the plan once it answers", async () => {
    let reads = 0;
    await renderPage({
      "/v1/lead-calling": () => {
        reads += 1;
        return reads === 1
          ? problem(503, { title: "Service unavailable", kind: "transient", retryable: true })
          : LEAD_CALLING_ROUTES["/v1/lead-calling"];
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("How new leads are called")).toBeTruthy();
    expect(screen.getByText("9am to 9pm")).toBeTruthy();
  });

  it("offers the hours in the same words as the rest of the page, inside the allowed window", async () => {
    await renderPage();
    openHours();
    const start = (await screen.findByLabelText("Start calling at")) as HTMLSelectElement;
    const words = [...start.options].map((option) => option.textContent);
    expect(words[0]).toBe("9am");
    expect(words.at(-1)).toBe("9pm");
    expect(words).toContain("9:15am");
  });

  it("opens the hours from their tile, with the cursor in them", async () => {
    await renderPage();
    expect(screen.queryByLabelText("Start calling at")).toBeNull();
    openHours();
    const start = await screen.findByLabelText("Start calling at");
    await waitFor(() => expect(document.activeElement).toBe(start));
  });

  it("opens on the hours when a link asks for them, and again when it is pressed again", async () => {
    window.history.replaceState(null, "", "#calling-hours");
    await renderPage();
    const start = await screen.findByLabelText("Start calling at");
    await waitFor(() => expect(document.activeElement).toBe(start));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.hash).toBe("");
  });

  it("does not open them for somebody who may not change them", async () => {
    window.history.replaceState(null, "", "#calling-hours");
    await renderPage({}, READ_ONLY_ME);
    await screen.findByText("Just arrived");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect((screen.getByRole("button", { name: "Change when we call" }) as HTMLButtonElement).disabled).toBe(true);
    window.history.replaceState(null, "", window.location.pathname);
  });

  it("takes a holiday with one press on its day, and saves it", async () => {
    const { calls } = await renderPage({ "PUT /v1/lead-calling": LEAD_CALLING_ROUTES["/v1/lead-calling"] });
    fireEvent.click(await screen.findByRole("button", { name: "Add a day" }));
    const days = within(await screen.findByRole("dialog")).getAllByRole("gridcell").filter((day) => day.getAttribute("aria-disabled") !== "true" && !day.hasAttribute("disabled"));
    fireEvent.click(days.at(-1)!.querySelector("button") ?? days.at(-1)!);
    expect(await screen.findByRole("list", { name: "Holidays" })).toBeTruthy();
    // The first holiday ticks the box that has callers told, in sight before the save.
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /We are closed on these days/ }).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.path === "/v1/lead-calling")).toBe(true));
    const body = JSON.parse(calls.find((c) => c.method === "PUT")?.body ?? "{}");
    expect(body.holidays).toHaveLength(1);
    expect(body.tell_callers_closed).toBe(true);
  });

  it("leaves callers untold where the business is open on those days", async () => {
    const plan = { ...LEAD_CALLING_ROUTES["/v1/lead-calling"], holidays: ["2027-01-14"], tell_callers_closed: false };
    const { calls } = await renderPage({ "/v1/lead-calling": plan, "PUT /v1/lead-calling": plan });
    const box = await screen.findByRole<HTMLInputElement>("checkbox", { name: /We are closed on these days/ });
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.path === "/v1/lead-calling")).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === "PUT")?.body ?? "{}").tell_callers_closed).toBe(true);
  });
});

describe("what the page says in one look", () => {
  const PLAN = LEAD_CALLING_ROUTES["/v1/lead-calling"];
  const today = new Date().toISOString();
  const CALLER: LeadSource["caller"] = {
    agent_id: "a1",
    agent_name: "Asha",
    chosen_by: "follow_up",
    called: true,
    follow_up_id: "f1",
    follow_up_name: "Call new leads",
  };
  const FORM = leadSource({ id: FORM_SOURCE_ID, source: "website_form", caller: CALLER });
  const card = async (name: string) =>
    (await within(await screen.findByRole("list", { name: "Your sources" })).findByText(name)).closest("li")?.textContent ?? "";

  it("counts a source's own accepted arrivals, and none that were turned away", async () => {
    await renderPage({
      [SOURCES_PATH]: sourceList(FORM, leadSource({ caller: CALLER })),
      [ACTIVITY_PATH]: {
        items: [
          delivery({ event_key: "a", first_at: today, last_at: today }),
          delivery({ event_key: "b", first_at: today, last_at: today }),
          delivery({ event_key: "c", first_at: today, last_at: today, outcome: "rejected", error: "ingest_no_phone" }),
        ],
      },
    });
    expect(await card("Website form")).toContain("2This week2 today");
    expect(await card("Website form")).toContain("AshaCalls them");
    expect(await card("Meta Lead Ads (Facebook / Instagram)")).toContain("0This week");
  });

  it("gives the last arrival and no count when the read does not reach back a week", async () => {
    await renderPage({
      [SOURCES_PATH]: sourceList(FORM, leadSource({ caller: CALLER })),
      [ACTIVITY_PATH]: {
        items: Array.from({ length: 50 }, (_, at) => delivery({ event_key: `k${at}`, first_at: today, last_at: today })),
      },
    });
    expect(await card("Website form")).toMatch(/Last\d+ /);
    expect(await card("Website form")).not.toContain("This week");
    expect(await card("Meta Lead Ads (Facebook / Instagram)")).toContain("Not counted yet");
  });

  it("names the campaign a form is linked to, and opens its people", async () => {
    const campaign_id = "018f3c00-0000-7000-8000-0000000000c1";
    const caller = { ...CALLER, chosen_by: "campaign" as const, follow_up_id: null, follow_up_name: null };
    await renderPage({ [SOURCES_PATH]: sourceList({ ...FORM, caller, campaign_id, campaign_name: "January health camp" }) });
    expect(await card("Website form")).toContain("January health campAsha calls them");
    const open = screen.getByRole("link", { name: /^Open the campaign/ });
    expect(open.getAttribute("href")).toBe(`/c/acme/campaigns/${campaign_id}?tab=people`);
  });

  it("says when a linked campaign calls nobody yet, and never that it does", async () => {
    const campaign_id = "018f3c00-0000-7000-8000-0000000000c1";
    const caller = { ...CALLER, chosen_by: "campaign" as const, follow_up_id: null, follow_up_name: null };
    const linked = { ...FORM, caller, campaign_id, campaign_name: "January health camp" };
    await renderPage({
      [SOURCES_PATH]: sourceList(
        { ...linked, name: "Draft form", campaign_status: "draft" },
        { ...linked, id: "s2", name: "Stopped form", campaign_status: "paused" },
        { ...linked, id: "s3", name: "Running form", campaign_status: "running" },
        // It plays a message now, so the account's own calls take them.
        { ...linked, id: "s4", name: "Message form", campaign_status: "running", caller: CALLER },
      ),
    });
    expect(await card("Draft form")).toContain("Asha calls them once it starts");
    expect(await card("Stopped form")).toContain("Stopped for now, so they wait");
    expect(await card("Running form")).toContain("January health campAsha calls them");
    expect(await card("Message form")).not.toContain("January health camp");
  });

  it("does not say that a switched-off Google Form turns anybody away", async () => {
    await renderPage({ [SOURCES_PATH]: sourceList({ ...FORM, source: "google_form", entry_kind: "sheet" as const, name: "Sign-up", active: false }) });
    expect(await card("Sign-up")).toContain("Not read for now");
    expect(await card("Sign-up")).not.toContain("turned away");
  });

  it("gives a Meta source's address and no header of ours, which Meta never sends", async () => {
    await renderPage({ [SOURCES_PATH]: sourceList(leadSource({ caller: CALLER })) });
    fireEvent.click(await screen.findByRole("button", { name: /^Address of Meta/ }));
    const address = await screen.findByRole("dialog", { name: /^Address of Meta/ });
    expect(address.textContent).toContain(`/hooks/v1/ingest/meta/${SOURCE_ID}`);
    expect(address.textContent).not.toContain("X-Ingest-Secret");
  });

  it("offers a form read from its sheet no address and no secret, and a website's one a new address", async () => {
    const google = { ...FORM, source: "google_form", entry_kind: "sheet" as const, name: "Farm visit sign-up" };
    await renderPage({ [SOURCES_PATH]: sourceList(google) });
    await card("Farm visit sign-up");
    expect(screen.queryByRole("button", { name: /^Address of/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^More actions for Farm visit sign-up/ }));
    expect(await screen.findByRole("menuitem", { name: "Change field names" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: /Issue a new/ })).toBeNull();
  });

  it("deletes a source after saying what goes and what stays", async () => {
    const campaign_id = "018f3c00-0000-7000-8000-0000000000c1";
    const source = { ...FORM, name: "Contact page", campaign_id, campaign_name: "January health camp", chosen_by_follow_ups: ["Ring the form"] };
    const { calls } = await renderPage({
      [SOURCES_PATH]: sourceList(source),
      [`DELETE ${SOURCES_PATH}/${FORM_SOURCE_ID}/permanently`]: new Response(null, { status: 204 }),
    });
    fireEvent.click(screen.getByRole("button", { name: /^More actions for Contact page/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete source" }));
    const window_ = await screen.findByRole("dialog", { name: "Delete Contact page?" });
    expect(window_.textContent).toContain("Everyone it brought stays in");
    expect(window_.textContent).toContain("January health camp gets nobody new from it.");
    expect(window_.textContent).toContain("It no longer starts Ring the form.");
    expect(window_.textContent).not.toContain("waiting to be read");
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    fireEvent.click(within(window_).getByRole("button", { name: "Delete source" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.path.endsWith("/permanently"))).toBe(true));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Delete Contact page?" })).toBeNull());
  });

  it("warns of entries nobody has read yet, and lets go of nothing on Cancel", async () => {
    const { calls } = await renderPage({
      [SOURCES_PATH]: sourceList(leadSource({ caller: CALLER })),
      [ACTIVITY_PATH]: { items: [delivery({ event_key: "a", outcome: "rejected", recoverable: true, source: "meta_lead_ads", lead_source_id: SOURCE_ID })] },
    });
    fireEvent.click(screen.getByRole("button", { name: /^More actions for Meta Lead Ads/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete source" }));
    const window_ = await screen.findByRole("dialog", { name: /^Delete Meta Lead Ads/ });
    expect(window_.textContent).toContain("1 entry waiting to be read is lost with it.");
    fireEvent.click(within(window_).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Delete Meta/ })).toBeNull());
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  });

  it("says a website form's secret is its address", async () => {
    await renderPage({ [SOURCES_PATH]: sourceList({ ...FORM, entry_kind: "address" as const, name: "Contact page" }) });
    fireEvent.click(await screen.findByRole("button", { name: /^Address of Contact page/ }));
    const address = await screen.findByRole("dialog", { name: "Address of Contact page" });
    expect(address.textContent).toContain("shown once");
    expect(address.textContent).not.toContain("/hooks/");
    fireEvent.click(within(address).getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: /^More actions for Contact page/ }));
    expect(await screen.findByRole("menuitem", { name: "Issue a new address" })).toBeTruthy();
  });

  it("does not say an agent calls people a switched-off source turns away", async () => {
    await renderPage({ [SOURCES_PATH]: sourceList({ ...FORM, active: false }) });
    expect(await card("Website form")).toContain("turned away");
    expect(await card("Website form")).toContain("Calls them when it is on");
    expect(screen.getByText("1 source")).toBeTruthy();
    expect(screen.getAllByText("Off").length).toBeGreaterThan(0);
  });

  it("says how many are on, and that nobody calls from some", async () => {
    await renderPage({
      [SOURCES_PATH]: sourceList(FORM, { ...FORM, id: "s2", active: false }, leadSource({ id: "s3", source: "zoho" })),
    });
    expect(await screen.findByText("3 sources")).toBeTruthy();
    expect(screen.getByText("2 on, 1 off")).toBeTruthy();
    expect(screen.getByText("Nobody calls from 1 of them")).toBeTruthy();
  });

  it("keeps the tile on the saved hours while new ones are unsaved, with Save in reach", async () => {
    await renderPage({ "/v1/lead-calling": { ...PLAN, hours_end: "18:00:00", days: ["mon", "tue", "wed"], holidays: ["2020-01-26"] } });
    // A holiday that has passed takes no day away.
    expect(await screen.findByText("Mon to Wed, India time")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change when we call" }));
    fireEvent.change(await screen.findByLabelText("Stop calling at"), { target: { value: "19:00" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    expect(screen.getByText("9am to 6pm")).toBeTruthy();
    expect(screen.queryByText("9am to 7pm")).toBeNull();
    expect(screen.getByText("Changes not saved")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.queryByText("Changes not saved")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("says what callers hear on a holiday as the box stands", async () => {
    await renderPage({ "/v1/lead-calling": { ...PLAN, holidays: ["2099-01-26"], tell_callers_closed: true } });
    expect(await screen.findByText("Every day but your holidays, India time")).toBeTruthy();
    expect(screen.getByText(/^Callers hear you are closed/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "We are closed on these days" }));
    expect(screen.getByText("Callers are not told you are closed.")).toBeTruthy();
    expect(screen.queryByText(/^Callers hear you are closed/)).toBeNull();
  });

  it("saves the after-hours and machine choices pressed on their cards", async () => {
    const { calls } = await renderPage({ "PUT /v1/lead-calling": PLAN });
    fireEvent.click(await screen.findByRole("radio", { name: "Hold them for me" }));
    expect(screen.getByText("They wait for you to choose.")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Hang up" }));
    fireEvent.change(screen.getByLabelText("If they name no time, call"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === "PUT")?.body ?? "{}")).toMatchObject({
      after_hours: "hold",
      detect_machines: true,
      callback_default_days: 3,
    });
  });

  it("lists every rule the server says is always on", async () => {
    await renderPage();
    const rules = within(await screen.findByRole("list", { name: "Always on" })).getAllByRole("listitem");
    expect(rules.map((rule) => rule.textContent)).toEqual(PLAN.always_applied);
  });

  it("shows only what was turned away when asked", async () => {
    await renderPage({
      [ACTIVITY_PATH]: {
        items: [delivery({ event_key: "a" }), delivery({ event_key: "b", outcome: "rejected", error: "ingest_no_phone" })],
      },
    });
    const log = await screen.findByRole("list", { name: "Just arrived" });
    expect(within(log).getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /^Turned away/ }));
    expect(within(log).getAllByRole("listitem")).toHaveLength(1);
    expect(log.textContent).toContain(NO_PHONE_SENTENCE);
  });

  it("opens the speed by source from a link, only for somebody who may read calls", async () => {
    const figures = { leads: 1, called: 1, median_s: 20, within_60s: 1, reached: 1, never_reached: 0, waiting: 0, interested: 0, from_release: 0 };
    const speed = {
      window: { period: null, start_at: today, end_at: today, timezone: "Asia/Kolkata" },
      total: figures,
      sources: [{ ...figures, source_id: FORM_SOURCE_ID, source: "website_form" }],
      other_sources: 0,
      compare: null,
      compare_min_leads: 30,
    };
    window.history.replaceState(null, "", "#how-fast-we-called");
    const first = await renderPage({ [`/v1/analytics/speed-to-lead?${askedFor(30)}`]: speed }, { ...ME, permissions: [...ME.permissions, "calls:read"] });
    expect(await within(await screen.findByRole("dialog")).findByRole("button", { name: "Download" })).toBeTruthy();
    first.unmount();
    window.history.replaceState(null, "", "#how-fast-we-called");
    await renderPage();
    await screen.findByText("Just arrived");
    expect(screen.queryByText("How fast we called")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    window.history.replaceState(null, "", window.location.pathname);
  });
});
