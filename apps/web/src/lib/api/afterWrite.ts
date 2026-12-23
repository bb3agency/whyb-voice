import type { QueryClient } from "@tanstack/react-query";

import { ApiProblem, TransportProblem } from "./client";

/**
 * Nobody knows whether the write was done: no reply, a reply cut short, a deadline of ours, or a
 * gateway's page in place of the API's answer. The API's own 5xx is not one: it says what it did.
 */
export function outcomeUnknown(error: unknown): boolean {
  if (error instanceof TransportProblem) return error.mayHaveHappened;
  if (!(error instanceof ApiProblem)) return false;
  return error.code === "request_timeout" || error.code === "gateway_lost";
}

/**
 * Whether a failed write leaves the screen possibly wrong about the record it wrote to: nobody
 * knows if it was done (no reply, a server error), or the record is not what the screen shows
 * (gone, or moved on in another tab). A plain refusal (403, 422) changed nothing.
 */
export function leavesDoubt(error: unknown): boolean {
  if (!(error instanceof ApiProblem)) return false;
  // Offline, nothing was sent and nothing can be read; a local sign-in refusal sent nothing either.
  if (error.status === 0) return error.kind === "transient" && error.code !== "transport_offline";
  return error.status >= 500 || error.status === 404 || error.status === 409 || error.status === 412;
}

/** The server or the way to it is at fault, so the answer says nothing about the record. */
function couldNotRead(error: unknown): boolean {
  return error instanceof ApiProblem && (error.status === 0 || error.status >= 500);
}

/**
 * The `meta` of a write the page makes by itself ("these notes were seen"). Nobody waits for its
 * outcome, so its failure reads nothing again: the dashboard opened while the server was failing
 * sent its thirty-five reads a second time for one such write.
 */
export const UNASKED = { unasked: true };

/**
 * Reads again what is on the screen after such a write, so "check whether it went through" is
 * answered by the page itself. Without it an accepted dispute still said "Open", beside a button
 * that accepts it.
 *
 * A read that cannot be made is put back as it was: the network that lost the write often loses
 * the read too, and a screen that swaps itself for "did not load" would take the form, and the
 * words about the write, with it.
 */
export async function readAgainAfterDoubt(client: QueryClient, error: unknown): Promise<void> {
  if (!leavesDoubt(error)) return;
  const shown = client
    .getQueryCache()
    .findAll({ type: "active", fetchStatus: "idle" })
    .filter((query) => query.state.status === "success");
  await Promise.all(
    shown.map(async (query) => {
      const before = query.state;
      await query.fetch().catch(() => {});
      if (query.state.status === "error" && couldNotRead(query.state.error)) query.setState(before);
    }),
  );
}
