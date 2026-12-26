import { NoticeBox } from "@/components/ui";
import { ApiProblem, type Session } from "@/lib/api/client";

import { AskUs } from "./AskUs";

/** Under a leads or calls list whose download was refused for its size: the way to ask for more. The
 *  toast that carries the refusal is gone in seconds. */
export function BiggerFiles({ session, error, code }: { session: Session; error: unknown; code: string }) {
  if (!(error instanceof ApiProblem) || error.code !== code) return null;
  return (
    <NoticeBox tone="neutral" title={error.message}>
      <p>
        {error.remediation}{" "}
        <AskUs session={session} kind="bigger_downloads">
          Or ask us for bigger files
        </AskUs>
      </p>
    </NoticeBox>
  );
}
