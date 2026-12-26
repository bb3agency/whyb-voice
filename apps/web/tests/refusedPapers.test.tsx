import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import VerifyBusinessPage from "@/app/c/[slug]/verify-business/page";
import { refusedPaper, stepStatuses } from "@/app/c/[slug]/verify-business/Steps";
import { PE_REGISTRATION_PATH } from "@/lib/api/dltRegistration";
import { KYC_PATH, type KycRecord } from "@/lib/api/kyc";
import { OWN_NUMBERS_PATHS } from "@/lib/api/ownNumbers";
import { PLEDGE_PATH } from "@/lib/api/verifyBusiness";

import { DLT_NOT_RECORDED, KYC_NOT_STARTED, OWNER_ME } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";

/** Papers we turned down: the page repeats what we said and marks only the paper it names. */

const refused = (reason: string, over: Partial<KycRecord> = {}): KycRecord =>
  ({
    ...KYC_NOT_STARTED,
    recorded: true,
    status: "rejected",
    is_verified: false,
    rejection_reason: reason,
    entity_type: "sole_proprietorship",
    legal_business_name: "Asha Flowers",
    gst_registered: false,
    submitted_at: "2026-12-26T06:00:00Z",
    digilocker_outstanding: false,
    self_verification_available: false,
    digilocker_consent: null,
    documents: [
      {
        id: "d1",
        slot: "business",
        kind: "udyam",
        filename: "udyam.pdf",
        content_type: "application/pdf",
        size_bytes: 10,
        uploaded_at: "2026-12-26T05:00:00Z",
        held: true,
      },
    ],
    ...over,
  });

const words = (record: KycRecord) =>
  Object.fromEntries(stepStatuses(record, undefined).map((step) => [step.id, [step.state, step.word]]));

describe("which paper the reviewer's sentence names", () => {
  it.each([
    ["The PAN photo is blurred. Send a clear one.", "owner"],
    ["The Udyam certificate is for another business.", "certificate"],
    ["Neither the certificate nor the PAN can be read.", null],
    ["The name does not match.", null],
  ])("%s", (reason, paper) => expect(refusedPaper(refused(reason))).toBe(paper));

  it("is no paper once the record is not refused", () => {
    expect(refusedPaper(refused("The PAN photo is blurred.", { status: "submitted" }))).toBeNull();
  });
});

describe("the steps after a refusal", () => {
  it("leaves the certificate standing when only the PAN was refused", () => {
    const steps = words(refused("The PAN photo is blurred. Send a clear one."));
    expect(steps.certificate).toEqual(["done", "Uploaded"]);
    expect(steps.owner).toEqual(["todo", "Send again"]);
  });

  it("asks for the certificate when it was the one refused, until another is there", () => {
    const reason = "The Udyam certificate is for another business.";
    expect(words(refused(reason)).certificate).toEqual(["todo", "Needs another"]);
    const replaced = refused(reason);
    replaced.documents = replaced.documents.map((document) => ({ ...document, uploaded_at: "2026-12-26T07:00:00Z" }));
    expect(words(replaced).certificate).toEqual(["done", "Uploaded"]);
  });

  it("marks neither when the sentence names both, or none", () => {
    for (const reason of ["Neither the certificate nor the PAN can be read.", "The name does not match."]) {
      expect(words(refused(reason)).certificate).toEqual(["done", "Uploaded"]);
      expect(words(refused(reason)).owner).toEqual(["todo", "To do"]);
    }
  });

  it("says what we said, then to fix it, and never asks for a certificate we did not refuse", async () => {
    await renderClientPage(<VerifyBusinessPage />, {
      "/v1/me": OWNER_ME,
      [KYC_PATH]: refused("The PAN photo is blurred. Send a clear one."),
      [PE_REGISTRATION_PATH]: DLT_NOT_RECORDED,
      [PLEDGE_PATH]: {
        version: 1,
        pledge_text: "We do not cold-call.",
        text_sha256: "0".repeat(64),
        is_current: true,
        accepted_version: 1,
        accepted_at: "2026-01-04T06:00:00Z",
      },
      [OWN_NUMBERS_PATHS.status]: { available: false },
    });
    expect(await screen.findByText("Next: fix what we said and send again.")).toBeTruthy();
    expect(screen.getByText("The PAN photo is blurred. Send a clear one.")).toBeTruthy();
    expect(screen.queryByText(/another business certificate|Needs another/)).toBeNull();
  });
});
