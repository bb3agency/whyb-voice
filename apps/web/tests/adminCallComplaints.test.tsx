import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import CallComplaintsPage from "@/app/admin/call-complaints/page";
import { complaintProofConfirmation, type AdminComplaint } from "@/lib/api/callComplaints";

import { renderAdminPage } from "./harness";

const uploads = vi.hoisted(() => [] as { path: string; confirmAction?: string; file: unknown }[]);

vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return {
    ...actual,
    apiUpload: async (_session: unknown, path: string, form: FormData, options: { confirmAction?: string }) => {
      uploads.push({ path, confirmAction: options.confirmAction, file: form.get("file") });
      return { ...COMPLAINT, status: "proof_submitted" };
    },
  };
});

/**
 * The operator's Call complaints page: proof owed first with its deadline, the consent on file
 * for the complainant, the proof upload behind its own confirmation, and the callback address
 * shown only when asked for.
 */

const ID = "0192f0aa-6666-7000-8000-000000000001";
const COMPLAINT: AdminComplaint = {
  id: ID,
  tenant_id: "t1",
  tenant_name: "Sri Lakshmi Traders",
  tenant_slug: "sri",
  reference_id: "PUCC-2026-990000051",
  status: "open",
  from_number: "+914049001234",
  to_number: "+919876543210",
  call_id: null,
  call_date: "2026-12-01",
  category: "Received spam call",
  rejection_reason: null,
  registered_at: "2026-12-10T08:00:00Z",
  proof_due_at: "2026-12-16T18:30:00Z",
  proof_sent_at: null,
};

const ME = {
  user_id: "admin-1",
  realm: "admin",
  role: "superadmin",
  permissions: ["org:read", "admin:tenants", "platform:config"],
  impersonating: false,
};

/** Two days after the deadline above. */
const LATER = Date.parse("2026-12-18T18:30:00Z");

describe("the call complaints page", () => {
  afterEach(() => vi.restoreAllMocks());

  it("lists a complaint, shows the consent on file and sends the proof", async () => {
    vi.spyOn(Date, "now").mockReturnValue(LATER);
    renderAdminPage(<CallComplaintsPage />, {
      "/v1/admin/me": ME,
      "/v1/admin/call-complaints": [
        COMPLAINT,
        { ...COMPLAINT, id: "c2", status: "rejected", rejection_reason: "Logo missing" },
      ],
      [`/v1/admin/call-complaints/${ID}`]: {
        complaint: COMPLAINT,
        consent: [
          {
            purpose: "marketing",
            status: "granted",
            source: "web_form_optin",
            captured_at: "2026-11-01T10:00:00Z",
            expires_at: null,
            call_id: null,
            in_window: true,
          },
        ],
      },
    });
    expect((await screen.findAllByText("Sri Lakshmi Traders")).length).toBe(2);
    // One state to a row: the deadline is past, so it says late and not "due".
    expect(screen.getAllByText("Proof late, was due 17 Dec 2026")).toHaveLength(2);
    expect(screen.getByText("Proof refused: Logo missing")).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Answer" })[0] as HTMLElement);
    expect(await screen.findByText("Inside 6 months")).toBeTruthy();
    // The ledger's codes are said in words.
    expect(screen.getByText(/Agreed, marketing calls\. From: web form optin/)).toBeTruthy();
    const send = screen.getByRole("button", { name: "Send proof" });
    expect(send.matches(":disabled")).toBe(true);
    const proof = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "proof.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Proof file"), { target: { files: [proof] } });
    await waitFor(() => expect(send.matches(":disabled")).toBe(false));
    fireEvent.click(send);
    await waitFor(() => expect(uploads).toHaveLength(1));
    expect(uploads[0]?.path).toBe(`/v1/admin/call-complaints/${ID}/proof`);
    expect(uploads[0]?.confirmAction).toBe(complaintProofConfirmation(ID));
    // Done: the row closes and focus is on its own button, not lost with the form.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Send proof" })).toBeNull());
    expect(document.activeElement).toBe(screen.getAllByRole("button", { name: "Answer" })[0]);
  });

  it("says a deleted number is deleted, and looks up no consent for it", async () => {
    const gone = { ...COMPLAINT, status: "accepted", to_number: null };
    renderAdminPage(<CallComplaintsPage />, {
      "/v1/admin/me": ME,
      "/v1/admin/call-complaints": [gone],
      [`/v1/admin/call-complaints/${ID}`]: { complaint: gone, consent: [] },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Answered" }));
    expect(await screen.findByText("a deleted number")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(await screen.findByText("The number is deleted, so its consent is not shown.")).toBeTruthy();
    expect(screen.queryByText(/Nothing recorded here/)).toBeNull();
  });

  it("says when there is nothing, and shows the callback address only when asked", async () => {
    const { calls } = renderAdminPage(<CallComplaintsPage />, {
      "/v1/admin/me": ME,
      "/v1/admin/call-complaints": [],
      "POST /v1/admin/call-complaints/callback-address": {
        address: "https://hooks.whybvoice.com/hooks/v1/carrier/plivo/ucc?callback_key=k",
      },
    });
    expect(await screen.findByText("No complaints.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    fireEvent.click(screen.getByRole("button", { name: "Show the callback address" }));
    expect(await screen.findByText(/carrier\/plivo\/ucc\?callback_key=k/)).toBeTruthy();
    const shown = calls.find((call) => call.method === "POST");
    expect(shown?.headers["X-Confirm-Action"]).toBe("show_complaint_address");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Copy callback address" }));
  });

  it("offers the callback address, which holds our key, to a superadmin only", async () => {
    renderAdminPage(<CallComplaintsPage />, {
      "/v1/admin/me": { ...ME, role: "operator", permissions: ["org:read", "admin:tenants"] },
      "/v1/admin/call-complaints": [],
    });
    expect(await screen.findByText("No complaints.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set up" })).toBeNull();
    expect(screen.queryByText("Show the callback address")).toBeNull();
  });

  it("stays closed to an operator without admin:tenants", async () => {
    renderAdminPage(<CallComplaintsPage />, {
      "/v1/admin/me": { ...ME, permissions: ["org:read"] },
    });
    expect(await screen.findByText(/answer call complaints/)).toBeTruthy();
  });
});
