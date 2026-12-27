import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EmailBouncing } from "@/app/c/[slug]/settings/alerts/EmailBouncing";

import { problem, renderClientPage, type ApiCall } from "./harness";
import { OWNER_ME } from "./fixtures/sharedReads";

/**
 * AN ADDRESS OUR EMAIL SERVICE STOPPED DELIVERING TO (D-1130): one short line per address, one
 * button to try again, the reason behind "Why?", no provider named, and nothing at all while
 * every address is fine.
 */

const BOUNCING = {
  bouncing: [{ address: "owner@rytu.in", reason: "bounced", since: "2026-12-18T10:00:00Z" }],
};

describe("emails that bounce", () => {
  it("says nothing while no address bounces", async () => {
    const { calls } = await renderClientPage(<EmailBouncing canWrite reason={null} />, {
      "/v1/me": OWNER_ME,
      "/v1/notifications/email-health": { bouncing: [] },
    });
    await waitFor(() => expect(calls.some((c) => c.path.includes("email-health"))).toBe(true));
    expect(screen.queryByText(/are bouncing/)).toBeNull();
  });

  it("says so when it could not check, since silence means every address is fine", async () => {
    await renderClientPage(<EmailBouncing canWrite reason={null} />, {
      "/v1/me": OWNER_ME,
      "/v1/notifications/email-health": problem(503, {
        type: "urn:whyb:internal/unavailable",
        title: "Unavailable",
        detail: "Unavailable",
        kind: "internal",
      }),
    });
    expect(await screen.findByText("We could not check your email addresses.")).toBeTruthy();
  });

  it("names the address, says why in the open, and tries again on one press", async () => {
    let cleared = false;
    const { calls } = await renderClientPage(<EmailBouncing canWrite reason={null} />, {
      "/v1/me": OWNER_ME,
      "/v1/notifications/email-health": BOUNCING,
      "POST /v1/notifications/email-health/retry": (call: ApiCall) => {
        cleared = true;
        expect(JSON.parse(call.body ?? "{}")).toEqual({ address: "owner@rytu.in" });
        return { bouncing: [] };
      },
    });
    expect(await screen.findByText("Emails to owner@rytu.in are bouncing")).toBeTruthy();
    expect(screen.getByText(/so we stopped/)).toBeTruthy();
    expect(screen.queryByText(/resend/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(cleared).toBe(true));
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    await waitFor(() => expect(screen.queryByText(/are bouncing/)).toBeNull());
  });

  it("keeps the button for someone who may not change it, disabled with the reason", async () => {
    await renderClientPage(<EmailBouncing canWrite={false} reason="Only the owner can do this" />, {
      "/v1/me": OWNER_ME,
      "/v1/notifications/email-health": BOUNCING,
    });
    const button = await screen.findByRole("button", { name: "Try again" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.getAttribute("title")).toBe("Only the owner can do this");
  });

  it("sends an owner to Settings for the billing address, and says who can to anybody else", async () => {
    const reads = { "/v1/me": OWNER_ME, "/v1/notifications/email-health": BOUNCING };
    const { unmount } = await renderClientPage(<EmailBouncing canWrite reason={null} />, reads);
    const link = await screen.findByRole("link", { name: "Settings" });
    expect(link.getAttribute("href")).toBe("/c/acme/settings#billing-address");
    expect(screen.getByRole("button", { name: "Ask us to change any other" })).toBeTruthy();
    unmount();

    for (const me of [
      { ...OWNER_ME, role: "staff", permissions: ["org:read"] },
      { ...OWNER_ME, impersonating: true },
    ]) {
      const page = await renderClientPage(<EmailBouncing canWrite={false} reason={null} />, { ...reads, "/v1/me": me });
      expect(await screen.findByText(/An owner can change the billing address in Settings\./)).toBeTruthy();
      expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
      page.unmount();
    }
  });

  it("sends a person whose own sign-in address bounces to Your account, and nobody else", async () => {
    for (const [email, offered] of [["Owner@Rytu.in", true], ["someone@rytu.in", false]] as const) {
      const page = await renderClientPage(<EmailBouncing canWrite reason={null} />, {
        "/v1/me": { ...OWNER_ME, email },
        "/v1/notifications/email-health": BOUNCING,
      });
      await screen.findByText("Emails to owner@rytu.in are bouncing");
      const link = screen.queryByRole("link", { name: "Your account" });
      expect(link?.getAttribute("href") ?? null).toBe(offered ? "/c/acme/account" : null);
      page.unmount();
    }
  });
});
