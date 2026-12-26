import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Providers } from "@/app/providers";
import { AnnouncementsScreen } from "@/app/admin/announcements/AnnouncementsScreen";
import {
  AUDIENCE_OPTIONS,
  audienceLabel,
  createInput,
  messageLength,
  updateInput,
  validateDraft,
  EMPTY_DRAFT,
} from "@/app/admin/announcements/announcementDraft";

import { noReply, problem, renderAdminPage } from "./harness";

const ME = {
  user_id: "admin-1",
  realm: "admin",
  role: "superadmin",
  permissions: ["admin:tenants"],
  impersonating: false,
};

const SHOWING = {
  id: "a1",
  message: "Planned maintenance on Sunday, 02:00 to 03:00 IST.",
  link_url: "/status",
  link_label: "Status page",
  tone: "warning",
  audience: "all",
  target_tenant_id: null,
  target_tenant_name: null,
  starts_at: "2026-10-24T03:30:00Z",
  ends_at: null,
  ended_at: null,
  state: "showing",
  created_at: "2026-10-24T03:00:00Z",
  updated_at: "2026-10-24T03:00:00Z",
};

describe("announcement draft rules", () => {
  it("counts code points after collapsing whitespace, as the server stores it", () => {
    expect(messageLength("  hello   world ")).toBe(11);
    expect(messageLength("నమస్కారం")).toBe([..."నమస్కారం"].length);
  });

  it("refuses what the server refuses, in words", () => {
    const errors = validateDraft({
      ...EMPTY_DRAFT,
      message: "x".repeat(281),
      linkUrl: "http://example.com",
      audience: "tenant",
    });
    expect(errors.message).toBe("Shorten it by 1 character.");
    expect(errors.linkUrl).toMatch(/https:\/\//);
    expect(errors.target).toBe("Choose the client who should see it.");
    expect(validateDraft({ ...EMPTY_DRAFT, message: "ok", linkLabel: "Go" }).linkLabel).toBe(
      "A link label needs a link.",
    );
  });

  it("refuses an end that has passed, whether or not a start is set", () => {
    const over = { ...EMPTY_DRAFT, message: "ok", endsAt: "2020-01-02T10:00" };
    for (const startsAt of ["", "2020-01-01T10:00"]) {
      expect(validateDraft({ ...over, startsAt }).endsAt).toBe("Pick an end that is still to come.");
    }
  });

  it("refuses a path a browser would read as another host, as the server does", () => {
    const linkError = (linkUrl: string) => validateDraft({ ...EMPTY_DRAFT, message: "ok", linkUrl }).linkUrl;
    expect(linkError("/\\evil.example")).toBeDefined();
    expect(linkError("/\t/evil.example")).toBeDefined();
    expect(linkError("/bil\nling")).toBeDefined();
    expect(linkError("/billing")).toBeUndefined();
    expect(linkError("/c/acme/billing")).toMatch(/Leave the account out/);
  });

  it("sends IST times with the instant they mean, and an unchosen start as now", () => {
    const body = createInput({ ...EMPTY_DRAFT, message: "Hi", startsAt: "2026-10-25T09:00", endsAt: "" });
    expect(body.starts_at).toBe("2026-10-25T03:30:00.000Z");
    expect(body.ends_at).toBeNull();
    expect(createInput({ ...EMPTY_DRAFT, message: "Hi" }).starts_at).toBeNull();
  });

  it("patches only what moved, and clears a link with null", () => {
    const before = { ...EMPTY_DRAFT, message: "Hi", linkUrl: "/billing" };
    expect(updateInput(before, before)).toEqual({});
    expect(updateInput(before, { ...before, linkUrl: "" })).toEqual({ link_url: null });
  });
});

describe("an announcement clients have not seen", () => {
  it("starts now when its start is cleared", () => {
    const before = { ...EMPTY_DRAFT, message: "Hi", startsAt: "2099-01-01T09:00" };
    const change = updateInput(before, { ...before, startsAt: "" });
    expect(Math.abs(Date.parse(change.starts_at ?? "") - Date.now())).toBeLessThan(5_000);
  });

  it("is called off, not ended", async () => {
    const later = { ...SHOWING, state: "scheduled", starts_at: "2099-01-01T03:30:00Z" };
    renderAdminPage(<AnnouncementsScreen />, {
      "/v1/admin/me": ME,
      "GET /v1/admin/announcements": { items: [later], total: 1 },
      "POST /v1/admin/announcements/a1/end": { ...later, state: "ended", ended_at: "2026-10-24T05:00:00Z" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /More actions for/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Call it off" }));
    const dialog = await screen.findByRole("dialog", { name: "Call off this announcement?" });
    expect(within(dialog).getByText(/will not be shown to every client/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Call it off" }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("the outbound audience (D-941)", () => {
  it("is offered, named in words, and sent as its wire value", () => {
    expect(AUDIENCE_OPTIONS.find((option) => option.value === "outbound")?.label).toBe(
      "Accounts that place calls",
    );
    expect(audienceLabel({ audience: "outbound", target_tenant_name: null })).toBe("Accounts that place calls");
    expect(createInput({ ...EMPTY_DRAFT, message: "Declare your numbers.", audience: "outbound" })).toMatchObject({
      audience: "outbound",
      target_tenant_id: null,
    });
  });
});

/** The button is off until the permission answer is in. */
async function openComposer() {
  const button = (await screen.findAllByRole("button", { name: "New announcement" }))[0] as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  return screen.findByRole("dialog");
}

describe("announcements screen", () => {
  it("lists what is showing with its audience and window", async () => {
    renderAdminPage(<AnnouncementsScreen />, {
      "/v1/admin/me": ME,
      "/v1/admin/announcements": { items: [SHOWING], total: 1 },
    });
    expect(await screen.findByText(SHOWING.message)).toBeTruthy();
    expect(screen.getByText("Showing now")).toBeTruthy();
    expect(screen.getByText("Until ended")).toBeTruthy();
    // Its kind, who sees it and the hour are one press away.
    fireEvent.click(screen.getByRole("button", { name: "About this announcement" }));
    expect(await screen.findByText("Heads up for every client.")).toBeTruthy();
    expect(screen.getByText(/to when it is ended, India time\./)).toBeTruthy();
  });

  it("names who sees one that is not for everybody, on its row", async () => {
    renderAdminPage(<AnnouncementsScreen />, {
      "/v1/admin/me": ME,
      "/v1/admin/announcements": { items: [{ ...SHOWING, audience: "trial" }], total: 1 },
    });
    expect(await screen.findByText("Trial accounts")).toBeTruthy();
  });

  it("says when the list is only the newest slice of the total", async () => {
    renderAdminPage(<AnnouncementsScreen />, {
      "/v1/admin/me": ME,
      "/v1/admin/announcements": { items: [SHOWING], total: 120 },
    });
    expect(await screen.findByText("The newest 1 of 120 are shown.")).toBeTruthy();
    // The rows on screen are not all of them, so no count is made from them.
    expect(document.body.textContent).not.toContain("1 showing now");
  });

  it("reads the older ones on request", async () => {
    const { calls } = renderAdminPage(<AnnouncementsScreen />, {
      "/v1/admin/me": ME,
      "/v1/admin/announcements": { items: [SHOWING], total: 80 },
      "/v1/admin/announcements?limit=100": { items: [SHOWING, { ...SHOWING, id: "a2", message: "An older one." }], total: 80 },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Show older" }));
    expect(await screen.findByText("An older one.")).toBeTruthy();
    expect(calls.some((c) => c.path === "/v1/admin/announcements?limit=100")).toBe(true);
  });

  it("puts a refusal in the drawer's foot, beside the button that was pressed", async () => {
    renderAdminPage(<AnnouncementsScreen />, {
      "/v1/admin/me": ME,
      "GET /v1/admin/announcements": { items: [], total: 0 },
      "POST /v1/admin/announcements": problem(403, { title: "Not allowed", detail: "Ask a super admin." }),
    });
    const drawer = await openComposer();
    fireEvent.change(within(drawer).getByLabelText("What it is"), { target: { value: "News" } });
    fireEvent.change(within(drawer).getByLabelText("Message"), { target: { value: "Hello" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Publish now" }));
    const notice = await within(drawer).findByRole("alert");
    expect(within(drawer).getByLabelText("Message").closest("form")?.contains(notice)).toBe(false);
  });

  it("asks before Cancel throws the typing away", async () => {
    renderAdminPage(<AnnouncementsScreen />, {
      "/v1/admin/me": ME,
      "/v1/admin/announcements": { items: [], total: 0 },
    });
    const drawer = await openComposer();
    fireEvent.change(within(drawer).getByLabelText("Message"), { target: { value: "Hello" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Cancel" }));
    const asked = await screen.findByRole("dialog", { name: "Close without saving?" });
    fireEvent.click(within(asked).getByRole("button", { name: "Keep editing" }));
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Hello");
  });

  it("says nothing is shown only when the server answered, and refuses a failed read", async () => {
    renderAdminPage(<AnnouncementsScreen />, {
      "/v1/admin/me": ME,
      "/v1/admin/announcements": problem(503, { title: "Unavailable" }),
    });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("Nothing is being shown to clients.")).toBeNull();
  });

  it("previews the notice live, counts characters, and publishes", async () => {
    const { calls } = renderAdminPage(<AnnouncementsScreen />, {
      "/v1/admin/me": ME,
      "GET /v1/admin/announcements": { items: [], total: 0 },
      "POST /v1/admin/announcements": { ...SHOWING, id: "a9", message: "New voices are here." },
    });
    expect(await screen.findByText("Nothing is being shown to clients.")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "New announcement" })[0]!);
    const drawer = await screen.findByRole("dialog");

    fireEvent.click(within(drawer).getByRole("button", { name: "Publish now" }));
    expect(await within(drawer).findByText("Write the message clients will read.")).toBeTruthy();
    // The first field that needs something, which is the headline (D-1228).
    expect(within(drawer).getByText("Say what it is in a few words.")).toBeTruthy();
    expect(document.activeElement).toBe(within(drawer).getByLabelText("What it is"));

    fireEvent.change(within(drawer).getByLabelText("What it is"), { target: { value: "New voices" } });

    fireEvent.change(within(drawer).getByLabelText("Message"), { target: { value: "New voices are here." } });
    expect(within(drawer).getByText("20 of 280 characters")).toBeTruthy();
    const preview = within(drawer).getByRole("region", { name: "Preview of the announcement" });
    expect(preview.textContent).toContain("New voicesNew voices are here.");

    await act(async () => {
      fireEvent.click(within(drawer).getByRole("button", { name: "Publish now" }));
    });
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.path === "/v1/admin/announcements")).toBe(true));
    const sent = calls.find((c) => c.method === "POST" && c.path === "/v1/admin/announcements");
    expect(JSON.parse(sent?.body ?? "{}")).toMatchObject({ headline: "New voices", message: "New voices are here.", audience: "all", tone: "info" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closes on its own when it was published and only the answer was lost", async () => {
    let published = false;
    const message = "New voices are here.";
    const { calls } = renderAdminPage(
      <Providers>
        <AnnouncementsScreen />
      </Providers>,
      {
        "/v1/admin/me": ME,
        "GET /v1/admin/announcements": () =>
          published ? { items: [{ ...SHOWING, id: "a9", headline: null, message }], total: 1 } : { items: [], total: 0 },
        "POST /v1/admin/announcements": () => {
          published = true;
          return noReply();
        },
      },
    );
    const drawer = await openComposer();
    fireEvent.change(within(drawer).getByLabelText("What it is"), { target: { value: "New voices" } });
    fireEvent.change(within(drawer).getByLabelText("Message"), { target: { value: message } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText(message)).toBeTruthy();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("asks before ending one, then ends it", async () => {
    const { calls } = renderAdminPage(<AnnouncementsScreen />, {
      "/v1/admin/me": ME,
      "GET /v1/admin/announcements": { items: [SHOWING], total: 1 },
      "POST /v1/admin/announcements/a1/end": { ...SHOWING, state: "ended", ended_at: "2026-10-24T05:00:00Z" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /More actions for/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "End now" }));
    const dialog = await screen.findByRole("dialog", { name: "End this announcement now?" });
    expect(within(dialog).getByText(/stops showing to every client/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "End it now" }));
    });
    await waitFor(() => expect(calls.some((c) => c.path === "/v1/admin/announcements/a1/end")).toBe(true));
  });
});
