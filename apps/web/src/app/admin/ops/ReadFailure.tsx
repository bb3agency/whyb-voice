import { forbiddenReason, isForbidden } from "@/app/admin/withheld";
import { ProblemNotice, RestrictionNote } from "@/components/ui";

/**
 * A list or a page of figures that did not come back. A refusal for want of a permission is said
 * once, as a rule rather than a failure, and without a retry that could only be refused again.
 */
export function ReadFailure({ error, what, onRetry }: { error: unknown; what: string; onRetry: () => void }) {
  return isForbidden(error) ? (
    <RestrictionNote reason={forbiddenReason(error) ?? "Your admin account cannot see this."} />
  ) : (
    <ProblemNotice error={error} what={what} onRetry={onRetry} />
  );
}
