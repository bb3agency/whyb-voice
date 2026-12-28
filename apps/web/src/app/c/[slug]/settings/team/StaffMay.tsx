"use client";

import { useActionFeedback } from "@/components/arc/feedback";
import { ListCard } from "@/components/callSentence";
import { ProblemNotice, Skeleton, ToggleSwitch } from "@/components/ui";
import { useSetStaffSwitches, useStaffSwitches, type StaffSwitches } from "@/lib/api/members";
import { useClientRealm } from "@/lib/api/session";

/** What the owner lets every member of staff do beyond the staff role (D-1305). */
export function StaffMay({ canChange }: { canChange: boolean }) {
  const { session } = useClientRealm();
  const switches = useStaffSwitches(session);
  return (
    <ListCard heading="h2" title="Staff may also">
      {switches.isPending ? (
        <Skeleton rows={2} label="Checking what staff may do" />
      ) : switches.isError ? (
        <ProblemNotice
          what="We could not check what staff may do."
          error={switches.error}
          onRetry={() => void switches.refetch()}
        />
      ) : (
        <div className="divide-y divide-line">
          <Row
            name="may_place_calls"
            label="Make calls"
            hint="Call one person, and move or cancel call-backs. Calls use the account's credit. Campaigns stay with the owner."
            switches={switches.data}
            canChange={canChange}
          />
          <Row
            name="may_play_recordings"
            label="Play recordings"
            hint="Listen to a call. Saving it as a file stays with the owner."
            switches={switches.data}
            canChange={canChange}
          />
        </div>
      )}
    </ListCard>
  );
}

function Row({
  name,
  label,
  hint,
  switches,
  canChange,
}: {
  name: keyof StaffSwitches;
  label: string;
  hint: string;
  switches: StaffSwitches;
  canChange: boolean;
}) {
  const { session } = useClientRealm();
  const save = useSetStaffSwitches(session);
  const feedback = useActionFeedback(save, { errorTitle: "Could not change what staff may do" });
  return (
    <div className="py-3">
      <ToggleSwitch
        label={label}
        hint={hint}
        checked={switches[name]}
        disabled={!canChange}
        status={feedback.status}
        onChange={(on) => feedback.run({ ...switches, [name]: on })}
      />
    </div>
  );
}
