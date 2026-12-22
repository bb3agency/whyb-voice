import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CarrierRecordingsPanel } from "@/app/admin/ops/CarrierRecordingsPanel";
import {
  CARRIER_RECORDINGS_PATH,
  deleteCarrierRecordingConfirmation,
  type CarrierRecording,
} from "@/lib/api/carrierRecordings";

import { renderAdminPage } from "./harness";

/** Recordings the phone company holds: each is read again and shown before it can be deleted. */

const ONE: CarrierRecording = {
  recording_id: "rec-1",
  call_id: "call-1",
  added_at: "2026-12-10T10:45:15Z",
  duration_s: 345,
  file_format: "mp3",
  kind: "normal",
};
const ALLOWED = { allowed: true, reason: null };

describe("CarrierRecordingsPanel", () => {
  it("says when there are none, and when the keys are missing", async () => {
    renderAdminPage(<CarrierRecordingsPanel access={ALLOWED} />, {
      [CARRIER_RECORDINGS_PATH]: { connected: false, recordings: [], total: 0, as_of: "2026-12-11T00:00:00Z" },
    });
    expect(await screen.findByText(/account keys are not saved/)).toBeTruthy();
  });

  it("shows a recording before deleting it under the route's step-up", async () => {
    const { calls } = renderAdminPage(<CarrierRecordingsPanel access={ALLOWED} />, {
      [CARRIER_RECORDINGS_PATH]: { connected: true, recordings: [ONE], total: 3, as_of: "2026-12-11T00:00:00Z" },
      [`${CARRIER_RECORDINGS_PATH}/rec-1`]: ONE,
      [`DELETE ${CARRIER_RECORDINGS_PATH}/rec-1`]: ONE,
    });
    expect(await screen.findByText("Showing 1 of 3.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete this recording" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Look at the recording of/ }));
    expect(await screen.findByText("normal, mp3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete this recording" }));
    // Asked first, and the question says it cannot be undone.
    const asked = screen.getByRole("dialog", { name: "Delete this recording at Plivo?" });
    expect(asked.textContent).toContain("It cannot be brought back");
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(within(asked).getByRole("button", { name: "Delete it" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    const sent = calls.find((c) => c.method === "DELETE");
    expect(sent?.headers["X-Confirm-Action"]).toBe(deleteCarrierRecordingConfirmation("rec-1"));
  });

  it("leaves the reader on the next recording once one is deleted", async () => {
    const two = { ...ONE, recording_id: "rec-2", added_at: "2026-12-09T10:45:15Z" };
    let held = [ONE, two];
    renderAdminPage(<CarrierRecordingsPanel access={ALLOWED} />, {
      [CARRIER_RECORDINGS_PATH]: () => ({ connected: true, recordings: held, total: held.length, as_of: "2026-12-11T00:00:00Z" }),
      [`${CARRIER_RECORDINGS_PATH}/rec-1`]: ONE,
      [`DELETE ${CARRIER_RECORDINGS_PATH}/rec-1`]: () => {
        held = [two];
        return ONE;
      },
    });
    fireEvent.click((await screen.findAllByRole("button", { name: /^Look at the recording of/ }))[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Delete this recording" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete it" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Look at the recording of 9 Dec/ })),
    );
  });

  it("renders nothing for an operator without the permission", () => {
    const { container } = renderAdminPage(
      <CarrierRecordingsPanel access={{ allowed: false, reason: "Needs ops:manage." }} />,
      {},
    );
    expect(container.textContent).toBe("");
  });
});
