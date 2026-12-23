import { forbiddenReason, isForbidden } from "@/app/admin/withheld";
import { NoticeBox, ProblemNotice } from "@/components/ui";

const CANNOT_SEE = "Your admin account cannot see this.";

/**
 * Why there is nothing to see here, in place of the page or the list it stands for. Put it alone in
 * a `Panel`: unlike `RestrictionNote`, whose plain line goes over controls that are still drawn, it
 * is all the page has to say, so the panel stays round it.
 */
export function Refused({ reason }: { reason: string | null }) {
  return <NoticeBox tone="neutral" title={reason ?? CANNOT_SEE} />;
}

/**
 * A list or a page of figures that did not come back. A refusal for want of a permission is said
 * once, as a rule rather than a failure, and without a retry that could only be refused again.
 */
export function ReadFailure({
  error,
  what,
  note,
  onRetry,
}: {
  error: unknown;
  what: string;
  /** What the failure does not mean; a refusal says nothing about the thing itself. */
  note?: string;
  onRetry: () => void;
}) {
  return isForbidden(error) ? (
    <Refused reason={forbiddenReason(error)} />
  ) : (
    <ProblemNotice error={error} what={what} note={note} onRetry={onRetry} />
  );
}
