"use client";

import { Languages } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { TintCard } from "@/components/console/lightCards";
import { ProblemNotice, RestrictionNote } from "@/components/ui";
import { useSetAppLanguage, type AppLanguage } from "@/lib/api/appLanguage";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";
import { endonym } from "@/lib/languageNames";
import { say } from "@/lib/words/say";

import { CardFoot } from "./cards";
import { ChoicePills } from "./ChoicePills";

/** Each in its own letters, so a person who reads only one of them finds the way back to it. */
const CHOICES: readonly { value: AppLanguage; label: string }[] = [
  { value: "en-IN", label: "English" },
  { value: "te-IN", label: endonym("te-IN") ?? "Telugu" },
];

/**
 * The language of the client's own screens, chosen on its own card of Settings. The card is there only
 * for an account that has the choice (`/v1/me`, `app_language`); for any other nothing is drawn and
 * nothing is asked for.
 */
export function AppLanguageCard() {
  const session = useClientSession();
  const language = useMe(session).data?.organization?.app_language ?? null;
  const save = useSetAppLanguage(session);
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", say("change the app language"));
  if (language === null) return null;
  return (
    <div id="app-language" className="grid scroll-mt-24">
      <TintCard icon={Languages} place="sea" title={say("App language")}>
        <ChoicePills
          label={say("App language")}
          options={CHOICES}
          value={save.isPending ? save.variables : language}
          disabled={!write.allowed}
          saving={save.isPending}
          onChoose={(next) => feedback.run(next as AppLanguage)}
        />
        <div className="mt-3 space-y-3 empty:hidden">
          <RestrictionNote reason={write.reason} />
          {save.error != null && <ProblemNotice error={save.error} />}
        </div>
        <CardFoot>
          <p className="text-meta text-ink-muted">
            {say("These screens and your notes, for your whole team.")} {say("Callers hear no difference.")}
          </p>
        </CardFoot>
      </TintCard>
    </div>
  );
}
