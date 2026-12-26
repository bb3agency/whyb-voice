import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { DigiLockerPanel } from "@/app/admin/ops/DigiLockerPanel";
import { DigiLockerPanel as RequireDigiLocker } from "@/app/admin/tenants/[tenantId]/kyc/KycReviewPanel";
import VerifyBusinessPage from "@/app/c/[slug]/verify-business/page";
import DigiLockerCallbackPage from "@/app/oauth/callback/digilocker/page";
import type { Me } from "@/lib/api/client";
import { DIGILOCKER_SETUP_PATH } from "@/lib/api/digilockerSetup";
import { PE_REGISTRATION_PATH } from "@/lib/api/dltRegistration";
import { KYC_PATH, type KycRecord } from "@/lib/api/kyc";
import { OWN_NUMBERS_PATHS } from "@/lib/api/ownNumbers";
import { DIGILOCKER_ENDED, PLEDGE_PATH, pendingRunKey } from "@/lib/api/verifyBusiness";
import { digilockerReturnKey, readDigiLockerAddress, takeDigiLockerReturn } from "@/lib/digilockerReturn";

import { openEveryInfo } from "./openInfo";
import { expectNoA11yViolations } from "./a11y";
import { DLT_NOT_RECORDED, KYC_NOT_STARTED } from "./fixtures/sharedReads";
import { problem, renderAdminPage, renderClientPage, type Routes } from "./harness";

/**
 * Verifying the owner with DigiLocker (D-1213): the choice, the consent, the trip there and
 * back, how each ending reads, and what the operator sees.
 */

const OWNER: Me = {
  impersonating: false,
  withheld_acts: [],
  permissions: ["org:read", "org:manage"],
  realm: "client",
  role: "owner",
  user_id: "user_1",
  organization: null,
};

const CONSENT: NonNullable<KycRecord["digilocker_consent"]> = {
  version: 1,
  purpose: "Check who is behind a business account",
  records: [
    { id_document: "aadhaar", sees: "Name and last 4 digits.", keeps: "The masked Aadhaar.", agree: "I agree to share my Aadhaar." },
    { id_document: "pan", sees: "Name and PAN.", keeps: "The masked PAN.", agree: "I agree to share my PAN." },
  ],
};

const READY: KycRecord = {
  ...KYC_NOT_STARTED,
  entity_type: "sole_proprietorship",
  legal_business_name: "Acme Stores",
  gst_registered: false,
  self_verification_available: true,
  digilocker_consent: CONSENT,
  documents: [
    {
      id: "0192f0aa-7777-7000-8000-000000000d01",
      slot: "business",
      kind: "udyam",
      filename: "udyam.pdf",
      content_type: "application/pdf",
      size_bytes: 1000,
      held: true,
      uploaded_at: "2026-10-08T09:00:00Z",
    },
  ],
};
const VERIFIED: KycRecord = { ...READY, recorded: true, status: "verified", is_verified: true, kyc_path: "digilocker" };
const ASKED: KycRecord = {
  ...VERIFIED,
  digilocker_required: true,
  digilocker_required_reason: "The owner's name did not match.",
  digilocker_outstanding: true,
};

const START = `POST ${KYC_PATH}/verification`;
const RETURN = `POST ${KYC_PATH}/verification/return`;

function routes(kyc: KycRecord, extra: Routes = {}): Routes {
  return {
    "/v1/me": OWNER,
    [KYC_PATH]: kyc,
    [PLEDGE_PATH]: { version: 2, pledge_text: "No cold calls.", text_sha256: "0".repeat(64), is_current: true, accepted_version: 2, accepted_at: "2026-12-09T01:54:44Z" },
    [OWN_NUMBERS_PATHS.status]: { available: false },
    [PE_REGISTRATION_PATH]: DLT_NOT_RECORDED,
    ...extra,
  };
}

const pick = async (name: RegExp) => fireEvent.click(await screen.findByRole("radio", { name }));
const goOn = () => screen.getByRole("button", { name: "Continue to DigiLocker" });

afterEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("choosing how the owner verifies", () => {
  it("chooses nothing for them, and asks for the consent of the record they choose", async () => {
    const { container } = await renderClientPage(<VerifyBusinessPage />, routes(READY));
    const group = await screen.findByRole("radiogroup", { name: "How will the owner verify?" });
    expect([...group.querySelectorAll("input")].map((one) => [one.value, one.checked])).toEqual([
      ["aadhaar", false],
      ["pan", false],
      ["manual", false],
    ]);
    await pick(/^Aadhaar/);
    expect(screen.getByText("The masked Aadhaar.")).toBeTruthy();
    expect(goOn().getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByRole("checkbox", { name: "I agree to share my Aadhaar." }));
    expect(goOn().getAttribute("aria-disabled")).toBeNull();
    // The other record has its own words, and its own tick.
    await pick(/^PAN, with/);
    expect((screen.getByRole("checkbox", { name: "I agree to share my PAN." }) as HTMLInputElement).checked).toBe(false);
    await expectNoA11yViolations(container, "DigiLocker");
  });

  it("sends the version agreed to and leaves for DigiLocker", async () => {
    const { calls } = await renderClientPage(
      <VerifyBusinessPage />,
      routes(READY, {
        [START]: { provider: "digilocker", provider_ref: "dl-1", redirect_url: "#at-digilocker", returns_code: true },
      }),
    );
    await pick(/^PAN, with/);
    fireEvent.click(screen.getByRole("checkbox", { name: "I agree to share my PAN." }));
    fireEvent.click(goOn());
    await waitFor(() => expect(window.location.hash).toBe("#at-digilocker"));
    const sent = calls.find((call) => call.method === "POST");
    expect(JSON.parse(sent?.body ?? "{}")).toEqual({
      entity_type: "sole_proprietorship",
      id_document: "pan",
      consent_version: 1,
    });
    // Nothing to ask about on a later visit: this answer comes back with a code.
    expect(window.sessionStorage.getItem(pendingRunKey("acme"))).toBeNull();
  });

  it("asks for the tick again when the words have changed", async () => {
    await renderClientPage(
      <VerifyBusinessPage />,
      routes(READY, {
        [START]: problem(422, {
          type: "https://whybvoice.com/problems/digilocker_consent_changed",
          detail: "What we ask you to agree to has changed since you opened this page.",
        }),
      }),
    );
    await pick(/^Aadhaar/);
    const tick = screen.getByRole("checkbox", { name: "I agree to share my Aadhaar." }) as HTMLInputElement;
    fireEvent.click(tick);
    fireEvent.click(goOn());
    expect(await screen.findByText(/has changed since you opened this page/)).toBeTruthy();
    expect(tick.checked).toBe(false);
  });

  it("does not name DigiLocker where it is not offered", async () => {
    await renderClientPage(
      <VerifyBusinessPage />,
      routes({ ...READY, self_verification_available: false, digilocker_consent: null }),
    );
    expect(await screen.findByRole("button", { name: "Send for review" })).toBeTruthy();
    expect(screen.queryByText(/DigiLocker/)).toBeNull();
  });

  it("offers no upload where we asked for DigiLocker", async () => {
    await renderClientPage(<VerifyBusinessPage />, routes(ASKED));
    const group = await screen.findByRole("radiogroup", { name: "What will the owner share?" });
    expect(group.querySelectorAll("input")).toHaveLength(2);
    expect(screen.getByText(/The owner's name did not match/)).toBeTruthy();
  });

  it("is the client's own to do, not a view-as operator's", async () => {
    await renderClientPage(
      <VerifyBusinessPage />,
      { ...routes(READY), "/v1/me": { ...OWNER, impersonating: true, withheld_acts: ["compliance.digilocker"] } },
    );
    await pick(/^Aadhaar/);
    expect((goOn() as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("coming back from DigiLocker", () => {
  const back = { state: "acme.abc", code: "the-code" };
  const hold = (returned: object = back) =>
    window.sessionStorage.setItem(digilockerReturnKey("acme"), JSON.stringify(returned));

  it("hands over what came back, once, and says it is done", async () => {
    hold();
    const { calls, container } = await renderClientPage(
      <VerifyBusinessPage />,
      routes(VERIFIED, { [RETURN]: { status: "applied", failure_reason: null, record: VERIFIED } }),
    );
    expect(await screen.findByText("DigiLocker confirmed you")).toBeTruthy();
    openEveryInfo(container);
    expect(screen.getByText("Only the DigiLocker result.")).toBeTruthy();
    const sent = calls.filter((call) => call.method === "POST");
    expect(sent.map((call) => JSON.parse(call.body ?? "{}"))).toEqual([back]);
    expect(window.sessionStorage.getItem(digilockerReturnKey("acme"))).toBeNull();
    await expectNoA11yViolations(container, "DigiLocker");
  });

  it("says the business is still being checked for a company", async () => {
    hold();
    const company = { ...READY, entity_type: "private_limited", recorded: true, status: "submitted", kyc_path: "digilocker" };
    await renderClientPage(
      <VerifyBusinessPage />,
      routes(company, { [RETURN]: { status: "applied", failure_reason: null, record: company } }),
    );
    expect(await screen.findByText("We are checking the business now.")).toBeTruthy();
  });

  it.each(Object.entries(DIGILOCKER_ENDED))("reads %s with one next step", async (reason, words) => {
    hold();
    const { container } = await renderClientPage(
      <VerifyBusinessPage />,
      routes(READY, { [RETURN]: { status: "applied", failure_reason: reason, record: READY } }),
    );
    expect(await screen.findByText(words.title)).toBeTruthy();
    expect(screen.getByText(words.next)).toBeTruthy();
    await expectNoA11yViolations(container, "DigiLocker");
  });

  it.each(Object.keys(DIGILOCKER_ENDED))("does not send %s to an upload where we asked for DigiLocker", async (reason) => {
    hold();
    await renderClientPage(
      <VerifyBusinessPage />,
      routes(ASKED, { [RETURN]: { status: "applied", failure_reason: reason, record: ASKED } }),
    );
    const notice = await screen.findByText(DIGILOCKER_ENDED[reason]!.title);
    expect(notice.closest('[role="status"]')?.textContent).not.toMatch(/upload/i);
  });

  it("says a late visit expired", async () => {
    hold();
    await renderClientPage(
      <VerifyBusinessPage />,
      routes(READY, { [RETURN]: { status: "expired", failure_reason: null, record: READY } }),
    );
    expect(await screen.findByText("That DigiLocker visit expired")).toBeTruthy();
  });

  it("leaves another business's answer alone", async () => {
    window.sessionStorage.setItem(digilockerReturnKey("other"), JSON.stringify(back));
    const { calls } = await renderClientPage(<VerifyBusinessPage />, routes(READY));
    await screen.findByRole("radiogroup", { name: "How will the owner verify?" });
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });
});

describe("the page DigiLocker returns to", () => {
  it.each([
    ["?code=c1&state=acme.abc", { slug: "acme", returned: { state: "acme.abc", code: "c1" } }],
    [
      "?error=access_denied&error_description=No&state=acme.abc",
      { slug: "acme", returned: { state: "acme.abc", error: "access_denied" } },
    ],
    ["?code=c1&error=access_denied&state=acme.abc", { slug: "acme", returned: { state: "acme.abc", error: "access_denied" } }],
    ["?code=c1", null],
    ["?state=acme.abc", null],
    // The slug becomes an address of ours, so nothing that could leave it is taken.
    ["?code=c1&state=%2F%2Fevil.example.abc", null],
    ["?code=c1&state=..%2Fadmin.abc", null],
  ])("reads %s", (search, expected) => {
    expect(readDigiLockerAddress(search)).toEqual(expected);
  });

  it("takes the code out of the address and keeps it for the business's screen", async () => {
    window.history.replaceState(null, "", "/oauth/callback/digilocker?code=c1&state=acme.abc");
    await act(async () => void render(<DigiLockerCallbackPage />));
    expect(window.location.search).toBe("");
    expect(takeDigiLockerReturn("acme")).toEqual({ state: "acme.abc", code: "c1" });
    expect(takeDigiLockerReturn("acme")).toBeNull();
  });

  it("says so when nothing usable came back", async () => {
    window.history.replaceState(null, "", "/oauth/callback/digilocker");
    await act(async () => void render(<DigiLockerCallbackPage />));
    expect(screen.getByRole("heading", { level: 1, name: "DigiLocker did not finish" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go back" }).getAttribute("href")).toBe("/c");
  });
});

describe("the operator's side", () => {
  const TENANT = "0192f0aa-7777-7000-8000-0000000000aa";
  const ADMIN = { ...READY, tenant_id: TENANT, digilocker_required: false, digilocker_outstanding: false };

  it.each([
    [{ digilocker_offered: false, digilocker_required: false }, false],
    [{ digilocker_offered: true, digilocker_required: false }, true],
    // Switched off since: it can still be lifted.
    [{ digilocker_offered: false, digilocker_required: true, digilocker_outstanding: true }, true],
  ])("offers to require DigiLocker only where one could be finished: %j", async (facts, shown) => {
    const { calls } = await renderAdminPage(
      <RequireDigiLocker tenantId={TENANT} access={{ allowed: true, refused: false, reason: null }} />,
      { [`/v1/admin/tenants/${TENANT}/kyc`]: { ...ADMIN, ...facts } },
    );
    await waitFor(() => expect(calls.some((call) => call.path.endsWith("/kyc"))).toBe(true));
    await act(async () => undefined);
    await waitFor(() => expect(screen.queryAllByText("Require DigiLocker").length > 0).toBe(shown));
  });

  it("shows the address to register, what is missing and what DigiLocker said", async () => {
    const { container } = await renderAdminPage(<DigiLockerPanel access={{ allowed: true, reason: null }} />, {
      [DIGILOCKER_SETUP_PATH]: {
        return_address: "https://app.whybvoice.com/oauth/callback/digilocker",
        missing: ["Save the DigiLocker client secret."],
        offered: false,
      },
      [`POST ${DIGILOCKER_SETUP_PATH}/check`]: { ok: false, said: "DigiLocker refused the ID or the secret." },
    });
    expect(await screen.findByText("https://app.whybvoice.com/oauth/callback/digilocker")).toBeTruthy();
    expect(screen.getByText("Save the DigiLocker client secret.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    expect(await screen.findByText("DigiLocker refused the ID or the secret.")).toBeTruthy();
    await expectNoA11yViolations(container, "DigiLocker");
  });
});
