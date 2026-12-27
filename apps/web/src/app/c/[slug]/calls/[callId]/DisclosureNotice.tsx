"use client";


import { AskUs } from "@/components/askUs/AskUs";
import { NoticeBox } from "@/components/ui";
import { useClientSession } from "@/lib/api/session";
import { say } from "@/lib/words/say";

/**
 * Was the disclosure line played? — the one compliance fact this screen can prove.
 *
 * Every agent must carry a non-null disclosure line (hard rule 5), and this column is
 * the per-call evidence that it reached the caller. Three states, not two: `null` means
 * the pipeline never recorded an answer, which is NOT the same as "no" and must not be
 * rendered as one — an owner told their call was non-compliant when we simply do not
 * know would go and change something that was never broken.
 */
export function DisclosureNotice({
  played,
  callId,
}: {
  played: boolean | null | undefined;
  callId: string;
}) {
  const session = useClientSession();
  if (played === true) return null;
  if (played === false) {
    return (
      <NoticeBox
        tone="stop"
        title={say("The AI notice did not play")}
        info={say("Callers must be told they are speaking to an AI. Ask us and we check the agent.")}
        infoLabel={say("why this matters")}
        action={
          <AskUs session={session} kind="ai_notice_check" subject={callId} look="button">
            {say("Ask us to check")}
          </AskUs>
        }
      />
    );
  }
  return null;
}
