import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConfigRow } from "@/app/admin/ops/config/ConfigRow";
import { ConfigForm } from "@/app/admin/ops/config/ConfigForm";
import type { ConfigField } from "@/lib/api/opsConfig";

import { SELF_SERVE_PRICE_META } from "./fixtures/opsConfig";
import { problem, renderAdminPage, type RouteAnswer } from "./harness";

/**
 * A7-13: a setting's description is one line; what an engineer needs (a vendor's field name,
 * a vendor figure with its source and date) moved to `details`, shown under Details.
 */

const FIELD: ConfigField = {
  key: "bolna_max_concurrent_calls",
  env_var: "BOLNA_MAX_CONCURRENT_CALLS",
  value: 5,
  source: "default",
  default: 5,
  has_default: true,
  kind: "integer",
  options: [],
  editable: true,
  applies: "live",
  caveat: null,
  etag: '"0"',
  updated_by: null,
  updated_at: null,
  note: null,
  ...SELF_SERVE_PRICE_META,
  label: "Simultaneous calls on our Bolna account",
  description: "Calls at once across every client, inbound and outbound. Set what Bolna granted.",
  details: "The figure Bolna confirmed for our account, with its date (VENDOR-STATED).",
};

describe("a console setting", () => {
  it("shows one line, and the rest under Details", () => {
    renderAdminPage(<ConfigRow field={FIELD} access={{ allowed: true, reason: null }} />, {});
    expect(screen.getByText(FIELD.description)).toBeTruthy();
    expect(screen.getByText(FIELD.details ?? "")).toBeTruthy();
  });
});

describe("a dollar rate far from the last known one", () => {
  it("is asked about once, and saved on a second press that says so", async () => {
    const rate: ConfigField = { ...FIELD, key: "usd_inr_rate", kind: "decimal", value: "95.00", default: "95.00", label: "Manual dollar rate", control: { ...FIELD.control, risk: "normal", risk_reason: null } };
    const said = "₹8.65 to the dollar is far from the last known rate, ₹86.5, published 26 Dec 2026. Nothing was saved.";
    let asked = 0;
    const { calls } = renderAdminPage(<ConfigForm field={rate} basis={'"0"'} onDone={() => {}} onWritten={() => {}} />, {
      "PUT /v1/ops/config/usd_inr_rate": (() => {
        asked += 1;
        return problem(409, { type: "https://whybvoice.com/problems/dollar_rate_far_off", title: "We could not complete that", detail: said, retryable: false });
      }) as RouteAnswer,
    });
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "8.65" } });
    fireEvent.click(screen.getByRole("button", { name: "Correcting a mistake" }));
    fireEvent.click(screen.getByRole("button", { name: "Save change" }));
    expect(await screen.findByText("Is this rate right?")).toBeTruthy();
    expect(screen.getByText(said)).toBeTruthy();
    // Another figure is another question: the yes was to this one.
    fireEvent.change(box, { target: { value: "86.5" } });
    expect(screen.queryByText("Is this rate right?")).toBeNull();
    fireEvent.change(box, { target: { value: "8.65" } });
    fireEvent.click(screen.getByRole("button", { name: /Save it anyway/ }));
    await waitFor(() => expect(asked).toBe(2));
    const sent = calls.filter((call) => call.method === "PUT").map((call) => new Headers(call.headers).get("X-Confirm-Action"));
    expect(sent).toEqual(["set_config:usd_inr_rate", "set_config_far_rate:usd_inr_rate"]);
  });
});

describe("a list of choices that holds one the platform no longer has", () => {
  it("shows it, so it can be taken out and the rest kept", async () => {
    const paused: ConfigField = {
      ...FIELD,
      key: "healer_paused_playbooks",
      kind: "string",
      value: "engine_webhooks,outbox_replay",
      default: "",
      label: "Paused repairs",
      options: [{ value: "outbox_replay", label: "Failed background jobs", hint: null, provider: null, unavailable_reason: null }] as ConfigField["options"],
      control: { ...FIELD.control, kind: "multi_select", multiple: true, risk: "normal", risk_reason: null },
    };
    const { calls } = renderAdminPage(<ConfigForm field={paused} basis={'"0"'} onDone={() => {}} onWritten={() => {}} />, {
      "PUT /v1/ops/config/healer_paused_playbooks": problem(503, { title: "Not now", detail: "Not now." }),
    });
    const stray = screen.getByRole<HTMLInputElement>("checkbox", { name: /engine_webhooks/ });
    expect(stray.checked).toBe(true);
    fireEvent.click(stray);
    fireEvent.click(screen.getByRole("button", { name: "Correcting a mistake" }));
    fireEvent.click(screen.getByRole("button", { name: "Save change" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));
    expect(JSON.parse(calls.find((call) => call.method === "PUT")!.body ?? "{}")).toMatchObject({ value: "outbox_replay" });
  });
});
