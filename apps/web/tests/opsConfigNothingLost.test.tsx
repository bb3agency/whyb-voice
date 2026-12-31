import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConfigScreen } from "@/app/admin/ops/config/ConfigScreen";
import { PANELS } from "@/app/admin/ops/config/configPanels";
import { KEYS_PANEL, panelAnchor, settingAnchor } from "@/app/admin/ops/config/configTopics";
import { ADMIN_ME_PATH } from "@/app/admin/access";
import { OPS_CONFIG_PATH, type ConfigList } from "@/lib/api/opsConfig";

import { OPS_CONFIG_FIELDS, OPS_CONFIG_GROUPS } from "./fixtures/opsConfig";
import { noReply, renderAdminPage, type Routes } from "./harness";

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/ops/config",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

/**
 * NOTHING ON THE PAGE IS OUT OF REACH (D-1405). The page is drawn from the file the server serves it
 * from, every topic of it is opened, and each setting and panel must stand in one of them. The server's
 * own test holds that file to every setting there is (`tests/ops_config_catalog_test.py`).
 */
const CONFIG: ConfigList = {
  fields: OPS_CONFIG_FIELDS,
  groups: OPS_CONFIG_GROUPS,
  bootstrap: [{ key: "app_env", env_var: "APP_ENV", label: "App env", reason: "it is read first.", configured: true }],
  config_version: 7,
  stale: false,
  never_loaded: false,
  config_changed_at: "2026-12-30T09:00:00Z",
};
const BOSS = {
  user_id: "admin_1",
  realm: "admin",
  role: "superadmin",
  permissions: ["platform:config", "platform:secrets", "ops:manage", "org:read"],
  email: null,
};
/** What the panels read for themselves. No answer is enough here: each says so in its own place. */
const PANEL_READS: Routes = Object.fromEntries(
  [
    "/v1/admin/number-pricing",
    "/v1/ops/dashboard-data-use",
    "/v1/ops/digilocker",
    "/v1/ops/engine-minute-prices",
    "/v1/ops/fx-rate",
    "/v1/ops/in-call-data-use",
    "/v1/ops/inr-llm-prices",
    "/v1/ops/live-apply?scope=platform&limit=3",
    "/v1/ops/model-prices",
    "/v1/ops/public-lookups",
    "/v1/ops/rate-card",
    "/v1/ops/secrets",
    "/v1/ops/secrets/kek",
    "/v1/ops/tts-prices/plan-fees",
  ].map((path) => [path, noReply()]),
);
const ROUTES: Routes = { [ADMIN_ME_PATH]: BOSS, [OPS_CONFIG_PATH]: CONFIG, ...PANEL_READS };
const TOPICS = OPS_CONFIG_GROUPS.flatMap((group) => group.topics);

beforeEach(() => window.localStorage.clear());

async function open(label: string) {
  fireEvent.click(await screen.findByRole("button", { name: `Open ${label}` }));
  return screen.getByRole("dialog", { name: label });
}

describe("the Configuration page", () => {
  it("draws every panel the console has, in one topic each", () => {
    expect(TOPICS.flatMap((topic) => topic.panels).sort()).toEqual([...Object.keys(PANELS), KEYS_PANEL].sort());
  });

  it("holds every setting, with its Change and its Details, and every panel, one tap away", async () => {
    renderAdminPage(<ConfigScreen />, ROUTES);
    const reached: string[] = [];
    for (const topic of TOPICS) {
      const drawer = await open(topic.label);
      const fold = within(drawer).queryByRole("button", { name: "Fine tuning" });
      if (fold?.getAttribute("aria-expanded") === "false") fireEvent.click(fold);
      for (const field of OPS_CONFIG_FIELDS.filter((each) => each.topic === topic.id)) {
        const row = drawer.querySelector<HTMLElement>(`#${settingAnchor(field.key)}`);
        expect(row, field.key).not.toBeNull();
        expect(row!.textContent).toContain(field.description);
        const change = field.key === "engine" ? { role: "link", name: "Switch engine" } : { role: "button", name: `Change ${field.label}` };
        expect(within(row!).getByRole(change.role, { name: change.name })).toBeTruthy();
        expect(within(row!).getByRole("button", { name: `Details: ${field.label}` })).toBeTruthy();
        expect(row!.closest("[hidden]"), field.key).toBeNull();
        reached.push(field.key);
      }
      for (const panel of topic.panels) expect(drawer.querySelector(`#${panelAnchor(panel)}`), panel).not.toBeNull();
      fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    }
    expect(reached.sort()).toEqual(OPS_CONFIG_FIELDS.map((field) => field.key).sort());
  }, 60_000);

  it("says on each row how many settings it holds", async () => {
    renderAdminPage(<ConfigScreen />, ROUTES);
    for (const topic of TOPICS) {
      const row = (await screen.findByRole("heading", { name: topic.label, level: 3 })).closest("li")!;
      expect(row.textContent).toContain(topic.line);
      const held = OPS_CONFIG_FIELDS.filter((field) => field.topic === topic.id).length;
      if (held > 0) expect(row.textContent).toContain(`${held} setting`);
      expect(within(row).queryAllByRole("switch")).toHaveLength(topic.switch ? 1 : 0);
    }
  });
});
