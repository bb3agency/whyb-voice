"use client";

import { useActionFeedback } from "@/components/arc/feedback";
import { ProblemNotice, Skeleton, ToggleSwitch } from "@/components/ui";
import { useSetStaffSwitches, useStaffSwitches, type StaffSwitches } from "@/lib/api/members";
import { useClientRealm } from "@/lib/api/session";

import { SWITCH_AT_THE_END } from "../cards";

/** What the owner lets every member of staff do beyond the staff role (D-1305), at the foot of their card. */
export function StaffMay({ canChange }: { canChange: boolean }) {
  const { session } = useClientRealm();
  const switches = useStaffSwitches(session);
  return (
    <section aria-label="Staff may also" className="mt-2.5 rounded-[0.8125rem] bg-surface px-3.75 pt-3 pb-1">
      <h3 className="text-body font-semibold text-(--place)">Staff may also</h3>
      {switches.isPending ? (
        <Skeleton rows={2} label="Checking what staff may do" />
      ) : switches.isError ? (
        <ProblemNotice
          what="We could not check what staff may do."
          error={switches.error}
          onRetry={() => void switches.refetch()}
        />
      ) : (
        <div className="mt-2 divide-y divide-line border-t border-line">
          <Row
            name="may_place_calls"
            label="Make calls"
            hint="One person at a time, on the account's credit. No campaigns."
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
    </section>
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
        className={SWITCH_AT_THE_END}
        label={label}
        hint={hint}
        checked={switches[name]}
        disabled={!canChange}
        status={feedback.status}
        onChange={(on) => feedback.run({ [name]: on })}
      />
    </div>
  );
}
