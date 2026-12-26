"use client";

import { useEffect, useState } from "react";

import { ActionButton, useAsyncAction } from "@/components/arc/feedback";
import { Section } from "@/components/console/section";
import { CopyButton } from "@/components/interior/copy-button";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { NOTICE_BAR, NOTICE_BASE, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import { useShortNotice, type NoticeLanguage } from "@/lib/api/compliancePack";
import { type Session } from "@/lib/api/client";
import { endonym } from "@/lib/languageNames";
import { fill, toPlainText, type BlankValues } from "@/lib/noticeDraft/blanks";

import { downloadText } from "./download";
import { SHORT_NOTICE_COPY as COPY } from "./copy";

/** Before the first answer arrives only English is known to exist. */
const ENGLISH_ONLY = [{ code: "en", name: "English" }];

/**
 * The short notice (D-943) in English and each language the server has its lines in
 * (`ShortNoticeOut.languages`): the version a caller actually reads. Each language is named
 * in its own script where the founder's data has the name. The words are the server's; the
 * blanks are filled from the same values as the full notice under it, so a business name typed
 * once fills both. Copy, download and a WhatsApp share carry the FILLED text; the
 * disclaimer stays on screen.
 */
export function ShortNotice({ session, values }: { session: Session; values: BlankValues }) {
  const [language, setLanguage] = useState<NoticeLanguage>("en");
  const notice = useShortNotice(session, language);
  // Kept across a language switch, so the choices stay on screen while the next one loads.
  const [offered, setOffered] = useState(ENGLISH_ONLY);
  const answered = notice.data?.languages;
  useEffect(() => {
    if (answered) setOffered(answered);
  }, [answered]);
  const languages = (answered ?? offered).map(({ code, name }) => ({
    value: code,
    label: endonym(code) ?? name,
  }));
  const filled = notice.data ? toPlainText(fill(notice.data.notice_markdown, values)) : "";

  const download = useAsyncAction(() => downloadText(filled, `privacy-notice-short-${language}.txt`, "text/plain"), {
    errorTitle: COPY.notDownloaded,
  });

  return (
    <Section panel title={COPY.heading}>
      <div className="space-y-4">
        <SegmentedControl
          label={COPY.languageLabel}
          options={languages}
          value={language}
          onValueChange={(next) => {
            const chosen = languages.find((option) => option.value === next);
            if (chosen) setLanguage(chosen.value);
          }}
        />
        {notice.error ? (
          <ProblemNotice error={notice.error} what="The short notice did not load." onRetry={() => void notice.refetch()} />
        ) : !notice.data ? (
          <Skeleton rows={6} label={COPY.loading} />
        ) : (
          <>
            <p role="note" className={`${NOTICE_BASE} ${NOTICE_BAR.warn} text-meta leading-snug`}>
              {notice.data.disclaimer}
            </p>
            <pre
              lang={language}
              className="max-w-prose whitespace-pre-wrap border-l-2 border-line pl-4 font-sans text-body text-ink [overflow-wrap:anywhere]"
            >
              {filled}
            </pre>
            <div className="flex flex-wrap gap-2">
              <CopyButton value={filled} label={COPY.copy} about={COPY.heading} variant="text" />
              <ActionButton
                variant="secondary-sm"
                status={download.status}
                successLabel={COPY.downloaded}
                aria-label={`${COPY.download}: ${COPY.heading}`}
                onClick={() => download.run()}
              >
                {COPY.download}
              </ActionButton>
              <a
                className={SECONDARY_BUTTON_SM}
                href={`https://wa.me/?text=${encodeURIComponent(filled)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {COPY.share}
              </a>
            </div>
          </>
        )}
      </div>
    </Section>
  );
}
