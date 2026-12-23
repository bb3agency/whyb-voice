"use client";

import { useQuery } from "@tanstack/react-query";

import { useAdminAccess } from "@/app/admin/access";
import { adminSession, type TenantDirectoryPage } from "@/lib/api/admin";
import { apiRequest } from "@/lib/api/client";

/** One request for every name a page needs: the largest page the directory gives. */
const DIRECTORY_PATH = "/v1/admin/tenants?limit=100";

type ClientRow = { name: string; slug: string };

/**
 * A client's business name and address word, for a list whose server answer names the client only
 * by address word or by id. Null while it is not known (no right to the directory, a client past
 * its first hundred), so the list shows what it was given.
 */
export function useClientRows(): (slugOrId: string) => ClientRow | null {
  const { allowed } = useAdminAccess("admin:tenants", "read clients' names");
  const rows = useQuery({
    queryKey: ["admin", "tenants", "names"],
    queryFn: async () => {
      const page = await apiRequest<TenantDirectoryPage>(adminSession(), DIRECTORY_PATH);
      return new Map(
        page.rows.flatMap(({ id, slug, name }) => [[slug, { name, slug }] as const, [id, { name, slug }] as const]),
      );
    },
    enabled: allowed,
    staleTime: 10 * 60_000,
  });
  return (slugOrId) => rows.data?.get(slugOrId) ?? null;
}

/** Only the name of `useClientRows`. */
export function useClientNames(): (slugOrId: string) => string | null {
  const row = useClientRows();
  return (slugOrId) => row(slugOrId)?.name ?? null;
}
