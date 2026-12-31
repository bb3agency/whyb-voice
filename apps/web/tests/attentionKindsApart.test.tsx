import { screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { EMPTY_NOTIFICATIONS, NOTIFICATIONS_PATH, OWNER_ME } from "./fixtures/sharedReads";
import { renderClientPage } from "./harness";

const item = (kind: string, title: string) => ({
  kind,
  id: kind,
  title,
  detail: "Booked for Fri 1 Jan, 4 pm.",
  rule: null,
  occurred_at: "2026-12-29T05:00:00Z",
  href: "/appointments",
});

it("a call, a booking that needs the owner and a cancelled one are choices with names of their own", async () => {
  const { default: AttentionPage } = await import("@/app/c/[slug]/attention/page");
  await renderClientPage(<AttentionPage params={Promise.resolve({ slug: "acme" })} />, {
    "/v1/me": OWNER_ME,
    [NOTIFICATIONS_PATH]: EMPTY_NOTIFICATIONS,
    "/v1/own-words": { person: "patient", people: "patients", booking: "appointment", bookings: "appointments" },
    "/v1/attention": {
      total: 6,
      counts: { call_needs_you: 3, booking_needs_you: 2, booking_cancelled: 1 },
      items: [
        item("call_needs_you", "Ravi needs you"),
        item("booking_needs_you", "Sita wants another time"),
        item("booking_cancelled", "Uma cancelled their appointment"),
      ],
    },
  });
  await screen.findByText("Sita wants another time");
  const names = screen.getAllByRole("radio").map((each) => each.getAttribute("aria-label") ?? each.textContent);
  expect(new Set(names.map((name) => name?.replace(/[\d,]+/g, "").trim())).size).toBe(names.length);
  expect(screen.getByRole("radio", { name: /Appointments/ })).toBeTruthy();
  expect(screen.getByRole("radio", { name: /Cancelled/ })).toBeTruthy();
});
