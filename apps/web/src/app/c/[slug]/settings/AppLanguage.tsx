"use client";

import { Languages } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { RowValue } from "@/components/console/rowValue";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { ProblemNotice, RestrictionNote } from "@/components/ui";
import { useSetAppLanguage, type AppLanguage } from "@/lib/api/appLanguage";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";
import { endonym } from "@/lib/languageNames";
import { say } from "@/lib/words/say";

import { FoldSection } from "../campaigns/FoldSection";

/** Each in its own letters, so a person who reads only one of them finds the way back to it. */
const CHOICES: readonly { value: AppLanguage; label: string }[] = [
  { value: "en-IN", label: "English" },
  { value: "te-IN", label: endonym("te-IN") ?? "Telugu" },
];

/**
 * The language of the client's own screens, as one row of Settings that opens in place. The row is
 * there only for an account that has the choice (`/v1/me`, `app_language`); for any other nothing is
 * drawn and nothing is asked for.
 */
export function AppLanguageRow() {
  const session = useClientSession();
  const language = useMe(session).data?.organization?.app_language ?? null;
  const save = useSetAppLanguage(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", say("change the app language"));
  if (language === null) return null;
  return (
    <FoldSection
      id="app-language"
      title={say("App language")}
      tone="settings"
      icon={Languages}
      value={<RowValue>{CHOICES.find((choice) => choice.value === language)?.label}</RowValue>}
    >
      <div className="space-y-3">
        <div className="text-body text-ink-muted">
          <p>{say("The words on these screens, for everybody on your team.")}</p>
          <p>{say("Notes on your calls change with it.")}</p>
          <p>{say("Callers hear no difference.")}</p>
        </div>
        <SegmentedControl
          label={say("App language")}
          options={CHOICES.map((choice) => ({ ...choice, disabled: !write.allowed || save.isPending }))}
          value={save.isPending ? save.variables : language}
          onValueChange={(next) => feedback.run(next as AppLanguage)}
        />
        <RestrictionNote reason={write.reason} />
        {save.error != null && <ProblemNotice error={save.error} />}
      </div>
    </FoldSection>
  );
}
