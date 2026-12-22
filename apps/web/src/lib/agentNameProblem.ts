import { ApiProblem } from "@/lib/api/client";

/**
 * The server's refusal when it is about the agent's name (taken, too long, not allowed), as one
 * sentence for the name's own field; null for any other refusal, which belongs by the button.
 */
export function agentNameProblem(error: unknown): string | null {
  if (!(error instanceof ApiProblem)) return null;
  const named = error.fields?.find((entry) => /(^|\.)name$/.test(entry.field));
  if (named) return named.message;
  return /(^|_)name(_|$)/.test(error.code) ? [error.message, error.remediation].filter(Boolean).join(" ") : null;
}
