import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import ClientAccountPage from "@/app/c/[slug]/account/page";
import { clientAuthn } from "@/lib/authn/clientAuthn";

import { problem, renderClientPage } from "./harness";
import { OWNER_ME } from "./fixtures/sharedReads";

/** The invitation page asks for a name and says "You can change it later": this is where. */
const PATH = "POST /v1/auth/client/name";

const save = async (name: string) => {
  fireEvent.change(screen.getByLabelText("Your name", { selector: "input" }), { target: { value: name } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  });
};

afterEach(() => {
  vi.unstubAllGlobals();
  clientAuthn.reset();
});

describe("your own name on Your account", () => {
  it("is added by somebody who left it empty, and shown at once", async () => {
    let me: Record<string, unknown> = { ...OWNER_ME, name: null };
    const { calls } = await renderClientPage(<ClientAccountPage />, {
      "/v1/me": () => me,
      [PATH]: () => {
        me = { ...me, name: "Lakshmi Rao" };
        return { changed: true };
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Add your name" }));
    await save("  Lakshmi Rao ");
    await waitFor(() => expect(screen.getByText("Lakshmi Rao")).toBeTruthy());
    const sent = calls.filter((call) => call.method === "POST" && call.path.endsWith("/name"));
    expect(sent.map((call) => JSON.parse(call.body ?? "null"))).toEqual([{ name: "Lakshmi Rao" }]);
    expect(screen.getByRole("button", { name: "Change your name" })).toBeTruthy();
  });

  it("keeps the form and what was typed when the save fails", async () => {
    await renderClientPage(<ClientAccountPage />, {
      "/v1/me": { ...OWNER_ME, name: "Lakshmi" },
      [PATH]: problem(503),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Change your name" }));
    await save("Lakshmi Rao");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Your name", { selector: "input" }).value).toBe("Lakshmi Rao");
  });
});
