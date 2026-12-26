"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { adminSession } from "./admin";
import { apiRequest } from "./client";
import { untilRefused } from "./queryRetry";
import type { components } from "./schema";

export type CallCapacity = components["schemas"]["CallCapacityOut"];

export const CALL_CAPACITY_PATH = "/v1/ops/call-capacity";
/** Lines fill and free in seconds; a quarter of a minute is as often as a person reads them. */
const READ_EVERY_MS = 15_000;

/** `GET /v1/ops/call-capacity` (`ops:manage`): the phone lines every client shares, now (D-1210). */
export function useCallCapacity(enabled: boolean): UseQueryResult<CallCapacity> {
  return useQuery({
    queryKey: ["ops", "call-capacity"],
    queryFn: () => apiRequest<CallCapacity>(adminSession(), CALL_CAPACITY_PATH),
    enabled,
    refetchInterval: untilRefused(() => READ_EVERY_MS),
  });
}
