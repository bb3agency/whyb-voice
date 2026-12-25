/**
 * Phone alerts on this browser (D-1054): which businesses are on here, and turning them off. Kept
 * apart from `desktopAlerts.ts` so signing out can use it without the console's own code.
 */

const DEVICE_KEY = (slug: string) => `whyb.phoneDevice.${slug}`;

export async function unsubscribeThisDevice(): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration("/");
  const subscription = await registration?.pushManager.getSubscription();
  await subscription?.unsubscribe();
}

/** The id the server gave this browser's subscription, kept so the list can say "this device". */
export function thisDeviceId(slug: string): string | null {
  try {
    return window.localStorage.getItem(DEVICE_KEY(slug));
  } catch {
    return null;
  }
}

export function rememberThisDevice(slug: string, id: string): void {
  try {
    window.localStorage.setItem(DEVICE_KEY(slug), id);
  } catch {
    // Storage blocked: the list cannot mark this device, and alerts still arrive.
  }
}

/**
 * Whether another business on this browser still has phone alerts on. The push subscription
 * belongs to the browser, not to a business, so every business this login turned alerts on
 * for shares one endpoint; dropping it for one would silence the others.
 */
export function otherBusinessUsesThisDevice(slug: string): boolean {
  try {
    const storage = window.localStorage;
    const prefix = DEVICE_KEY("");
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key !== null && key.startsWith(prefix) && key !== DEVICE_KEY(slug)) return true;
    }
    return false;
  } catch {
    // Storage unreadable: keep the subscription rather than risk another business's alerts.
    return true;
  }
}

export function forgetThisDevice(slug: string): void {
  try {
    window.localStorage.removeItem(DEVICE_KEY(slug));
  } catch {
    // Nothing was kept.
  }
}

/** How long a sign-out waits for the browser to drop its subscription before it goes on. */
const STOP_WITHIN_MS = 2_000;

/**
 * After a person signs out: this browser stops getting phone alerts, whichever business they were
 * for. Otherwise a shared computer goes on showing one business's callers to whoever uses it next.
 * The push service then answers "gone" to the server's next alert and the device is taken off the
 * list there. Never fails: a sign-out that worked is not refused for it.
 */
export async function stopAlertsOnThisBrowser(): Promise<void> {
  const stop = async () => {
    try {
      await unsubscribeThisDevice();
    } catch {
      return;
    }
    try {
      const storage = window.localStorage;
      const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
      for (const key of keys) if (key?.startsWith(DEVICE_KEY(""))) storage.removeItem(key);
    } catch {
      // Storage blocked: nothing was kept.
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    stop(),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, STOP_WITHIN_MS);
    }),
  ]);
  clearTimeout(timer);
}
