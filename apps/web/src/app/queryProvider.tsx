"use client";

import { UpdateWatcher } from "@/components/UpdateWatcher";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { UNASKED, readAgainAfterDoubt } from "@/lib/api/afterWrite";
import { askAgainOnMount, queryRetryDelay, recoverTogether, shouldRetryQuery } from "@/lib/api/queryRetry";
import { liveStaleTime } from "@/lib/live/liveStatus";

/**
 * Query defaults, chosen from the API's error contract rather than from taste.
 *
 * `retryable` on a problem+json body tells us whether a retry can possibly help —
 * a compliance refusal, a 403 or a validation failure will fail identically forever,
 * so retrying them just delays the message the user needs to read.
 *
 * By itself on the sign-in, sign-up and status pages, which hold no tooltip: `Providers` adds the
 * tooltips, and with them a floating-panel library those pages would only wait for.
 */
export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => {
    const made: QueryClient = new QueryClient({
      queryCache: new QueryCache(recoverTogether(() => made)),
      mutationCache: new MutationCache({
        onError: (error, _sent, _context, write) => {
          if (write.meta !== UNASKED) void readAgainAfterDoubt(made, error);
        },
      }),
      defaultOptions: {
        queries: {
          staleTime: liveStaleTime,
          retry: shouldRetryQuery,
          retryDelay: queryRetryDelay,
          retryOnMount: askAgainOnMount,
        },
        mutations: {
          // Never auto-retry a mutation: the expensive ones place phone calls, and
          // their safety net is the server's Idempotency-Key handling, not a client
          // guess about whether the first attempt landed.
          retry: false,
          // TanStack's default holds a write made offline and sends it by itself later: the
          // button worked for ever, its dialog could not be closed, and an account was closed
          // long after the press. Sent at once it fails at once, and says nothing was sent.
          networkMode: "always",
        },
      },
    });
    return made;
  });
  return (
    <QueryClientProvider client={client}>
      {children}
      <UpdateWatcher />
    </QueryClientProvider>
  );
}
