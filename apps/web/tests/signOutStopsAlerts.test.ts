import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clientAuthn } from "@/lib/authn/clientAuthn";
import { rememberThisDevice, thisDeviceId } from "@/lib/phoneDevice";

/**
 * A shared computer: phone alerts belong to the browser, so they must stop when the person signs
 * out, whichever business they were for. A refused sign-out leaves the person in, and their alerts.
 */
const unsubscribe = vi.fn(async () => true);

function browserWithAlerts(getRegistration: () => Promise<unknown>) {
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { getRegistration } });
}
const registered = async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe }) } });

function answer(status: number, body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })),
  );
}

beforeEach(() => {
  unsubscribe.mockClear();
  browserWithAlerts(registered);
  rememberThisDevice("acme", "d1");
  rememberThisDevice("other", "d2");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, "serviceWorker");
  localStorage.clear();
});

describe("signing out on a shared computer", () => {
  it.each(["signOut", "signOutEverywhere"] as const)("%s stops every business's alerts here", async (act) => {
    answer(200, { revoked: 1 });
    expect(await clientAuthn[act]()).toBe(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect([thisDeviceId("acme"), thisDeviceId("other")]).toEqual([null, null]);
  });

  it("leaves them on when the sign-out did not go through", async () => {
    answer(500, { type: "https://whybvoice.com/problems/internal", title: "Trouble", status: 500 });
    await expect(clientAuthn.signOut()).rejects.toBeTruthy();
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(thisDeviceId("acme")).toBe("d1");
  });

  it("does not hold the sign-out for a browser that never answers", async () => {
    vi.useFakeTimers();
    browserWithAlerts(() => new Promise(() => {}));
    answer(200, { revoked: 1 });
    const done = clientAuthn.signOut();
    await vi.advanceTimersByTimeAsync(2_500);
    expect(await done).toBe(1);
  });
});
