"use client";

/**
 * What our own admins did to the platform, newest first:
 *
 *     GET /v1/ops/activity   `ops:manage`, admin realm
 *
 * The acts on one client are on that client's Activity page (`useTenantActivity`).
 */

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { adminSession } from "./admin";
import { apiRequest } from "./client";
import type { components } from "./schema";

export type PlatformActivityPage = components["schemas"]["PlatformActivityOut"];
export type PlatformActivityEntry = components["schemas"]["PlatformActivityEntryOut"];

export const PLATFORM_ACTIVITY_PAGE_SIZE = 25;

export const PLATFORM_ACTIVITY_KEY = ["admin", "ops", "activity"] as const;

export function usePlatformActivity(offset: number, enabled = true): UseQueryResult<PlatformActivityPage> {
  return useQuery({
    queryKey: [...PLATFORM_ACTIVITY_KEY, offset],
    queryFn: () =>
      apiRequest<PlatformActivityPage>(
        adminSession(),
        `/v1/ops/activity?limit=${PLATFORM_ACTIVITY_PAGE_SIZE}&offset=${offset}`,
      ),
    enabled,
    placeholderData: (previous) => previous,
  });
}
