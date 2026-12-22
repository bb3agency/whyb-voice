"use client";

import { useQuery } from "@tanstack/react-query";

import { useAdminAccess } from "@/app/admin/access";
import { adminSession, type TenantDirectoryPage } from "@/lib/api/admin";
import { apiRequest } from "@/lib/api/client";

/** One request for every name a page needs: the largest page the directory gives. */
const DIRECTORY_PATH = "/v1/admin/tenants?limit=100";

/**
 * A client's business name, for a list whose server answer names the client only by address word
 * or by id. Null while it is not known (no right to the directory, a client past its first
 * hundred), so the list shows what it was given.
 */
export function useClientNames(): (slugOrId: string) => string | null {
  const { allowed } = useAdminAccess("admin:tenants", "read clients' names");
  const names = useQuery({
    queryKey: ["admin", "tenants", "names"],
    queryFn: async () => {
      const page = await apiRequest<TenantDirectoryPage>(adminSession(), DIRECTORY_PATH);
      return new Map(page.rows.flatMap((row) => [[row.slug, row.name] as const, [row.id, row.name] as const]));
    },
    enabled: allowed,
    staleTime: 10 * 60_000,
  });
  return (slugOrId) => names.data?.get(slugOrId) ?? null;
}
