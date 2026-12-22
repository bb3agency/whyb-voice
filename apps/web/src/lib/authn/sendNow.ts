/**
 * For every write of the sign-in screens: TanStack holds a mutation made while the browser is
 * offline and sends it later by itself, so "Signing in…" would spin with no answer and a
 * sign-out would seem to have worked. Sent at once, it fails at once, and the screen says
 * "Could not connect".
 */
export const SEND_NOW = { networkMode: "always" } as const;
