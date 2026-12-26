import { useOpenClientRequests } from "@/lib/api/clientRequests";

import { waitBand } from "@/lib/api/holds";

/** Where what clients asked us for is answered. */
export const CLIENT_REQUESTS_HREF = "/admin/client-requests";

/**
 * What clients asked us for, as the bell's rows (D-1225): one for each request, naming the client and
 * the thing, or one line while there is none or the list could not be read. `enabled` is false for an
 * account the server would refuse, which then has no rows at all.
 */
export function useClientRequestQueue(enabled: boolean) {
  const asked = useOpenClientRequests(enabled);
  return {
    queue: {
      label: "Client requests",
      href: CLIENT_REQUESTS_HREF,
      count: asked.data?.length,
      failed: asked.error != null,
    },
    // Undefined until the list arrives: the bell then draws the queue's own line.
    rows: asked.data?.map((request) => ({
      id: `client-request:${request.id}`,
      title: `${request.name} asks: ${request.title}`,
      href: CLIENT_REQUESTS_HREF,
      tone: waitBand(request.created_at) === "stop" ? ("danger" as const) : ("warn" as const),
      at: request.created_at,
    })),
    refetch: () => void asked.refetch(),
  };
}
