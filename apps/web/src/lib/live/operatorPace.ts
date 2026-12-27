import { lookup } from "@/lib/lookup";

/**
 * How often the operator console reads a family again on live notes. Its stream carries every
 * client's notes, so with calls going somewhere all day a note is always waiting; at the client
 * console's five seconds each open screen would be asked for twelve times a minute. An operator's
 * own change does not wait for this: its mutation refetches what it changed.
 */
export const OPERATOR_REPEAT_MS = 30_000;

/** Answers the server works out by visiting every client, or keeps for this long itself. */
const SLOWER_MS: Readonly<Record<string, number>> = {
  // The worker recomputes the board every two minutes (`admin/health.BOARD_REFRESH_S`).
  "admin/client-health": 120_000,
  "admin/new-numbers": 120_000,
  "admin/fleet-spend": 300_000,
  "admin/tts-speaking-rate": 300_000,
  "admin/ops/call-mistakes": 300_000,
  "admin/ops/reply-speed": 300_000,
  "admin/ops/reply-times": 300_000,
};

export const operatorRepeatMs = (family: string): number => lookup(SLOWER_MS, family) ?? OPERATOR_REPEAT_MS;
