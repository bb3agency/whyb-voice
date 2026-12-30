"use client";

import { useId, useState } from "react";

import { useAdminAccess } from "@/app/admin/access";
import { HAIRLINE_LIST } from "@/components/admin/kit";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { ProblemNotice, RestrictionNote, Skeleton, formatCountOf, formatIST } from "@/components/ui";
import { useKbPutBack, useKbVersions, type KbSource, type KbVersion } from "@/lib/api/admin";
import { lookup } from "@/lib/lookup";

import { SourceWords } from "./SourceWords";
import { useClientName } from "./clientRows";

/**
 * Going back to what something said before (FLOWS §7): each live item that has earlier versions,
 * and under it the list of them. Nothing at all where no version can be put back, which is the
 * server's answer (`earlier_versions`), never a guess from a version number.
 */
export function EarlierVersions({ tenantId, slug, live }: { tenantId: string; slug: string; live: readonly KbSource[] }) {
  // By name: the list arrives by latest change, and an item just put back would jump to the top.
  const items = live
    .filter((source) => source.earlier_versions > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
  const write = useAdminAccess("agents:write", "put an earlier version back");
  // By name: a put-back makes another version the live one, and the list stays open on the item.
  const [open, setOpen] = useState<string | null>(null);
  if (items.length === 0) return null;
  return (
    <Section panel headingLevel={3} title="Earlier versions">
      <p className="text-meta text-ink-muted">What these said before they were changed.</p>
      <RestrictionNote reason={write.reason} />
      <ul className={`mt-3 ${HAIRLINE_LIST}`}>
        {items.map((source) => (
          <li key={source.name} className="py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <p className="min-w-0 text-body [overflow-wrap:anywhere]">
                <span className="font-emphasis text-ink">{source.name}</span>{" "}
                <span className="text-meta text-ink-muted">Version {source.version} in use</span>
              </p>
              <button
                type="button"
                className={TEXT_ACTION}
                aria-expanded={open === source.name}
                aria-label={`Earlier versions of ${source.name}`}
                onClick={() => setOpen(open === source.name ? null : source.name)}
              >
                {open === source.name ? "Close" : `Earlier versions (${source.earlier_versions})`}
              </button>
            </div>
            {open === source.name ? (
              <VersionList tenantId={tenantId} slug={slug} live={source} allowed={write.allowed} />
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function VersionList({
  tenantId,
  slug,
  live,
  allowed,
}: {
  tenantId: string;
  slug: string;
  live: KbSource;
  allowed: boolean;
}) {
  const list = useKbVersions(tenantId, live.id);
  const clientName = useClientName(tenantId);
  const [reading, setReading] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<KbVersion | null>(null);
  const putBack = useKbPutBack(tenantId);
  const feedback = useActionFeedback(putBack, {
    errorDisplay: "inline",
    successToast: (_data, version) => `${live.name}: version ${version.version} is in use again`,
  });
  const wordsId = useId();
  if (!list.data) {
    return (
      <div className="mt-3">
        {list.isError ? (
          <ProblemNotice what="The earlier versions did not load." error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <Skeleton rows={2} label="Loading the earlier versions" />
        )}
      </div>
    );
  }
  const { versions, cut } = list.data;
  return (
    <div className="mt-3 border-l-2 border-line pl-3 sm:pl-4">
      <ul className={HAIRLINE_LIST}>
        {versions.map((version) => {
          const shown = reading === version.source_id;
          return (
            <li key={version.source_id} className="py-2.5 first:pt-0">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="min-w-0">
                  <p className="text-body font-emphasis text-ink">Version {version.version}</p>
                  <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
                    Live from {formatIST(version.live_from)} · {madeBy(version)} · {formatCountOf(version.chunks, "part")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <button
                    type="button"
                    className={TEXT_ACTION}
                    aria-expanded={shown}
                    aria-controls={shown ? wordsId : undefined}
                    aria-label={`${shown ? "Hide" : "Read"} version ${version.version} of ${live.name}`}
                    onClick={() => setReading(shown ? null : version.source_id)}
                  >
                    {shown ? "Hide" : "Read it"}
                  </button>
                  <ActionButton
                    variant="secondary-sm"
                    disabled={!allowed}
                    aria-label={`Use version ${version.version} of ${live.name}`}
                    onClick={() => {
                      putBack.reset();
                      setChoosing(version);
                    }}
                  >
                    Use this version
                  </ActionButton>
                </div>
              </div>
              {shown ? (
                <div id={wordsId} className="mt-3">
                  <SourceWords slug={slug} sourceId={version.source_id} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {cut ? (
        <p className="mt-2 text-meta text-ink-muted">
          The newest {versions.length} are shown. There are older ones.
        </p>
      ) : null}
      {choosing ? (
        <ConfirmDialog
          title={`Use version ${choosing.version} of ${live.name}?`}
          confirmLabel="Use this version"
          pendingLabel="Putting it back…"
          tone="primary"
          status={feedback.status}
          error={putBack.error}
          onCancel={() => setChoosing(null)}
          onConfirm={() => putBack.mutate(choosing, { onSuccess: () => setChoosing(null) })}
        >
          <p>
            From their next call, every agent of {clientName} answers from version {choosing.version} and no longer from
            version {live.version}.
          </p>
          <p>{lookup(WHAT_COMES_LATER, live.kind) ?? WHAT_COMES_LATER.text}</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function madeBy({ made_by, person }: KbVersion): string {
  if (made_by === "read_again") return "Read again by us";
  if (made_by === "operator") return person ? `Added by us (${person})` : "Added by us";
  return `Added by ${person ?? "the client"}`;
}

/** What can take the version's place afterwards, by what the item is. */
const WHAT_COMES_LATER: Record<string, string> & { text: string } = {
  url: "We read this page every day. The version you choose stays until the page changes again. Then its new words come in as the next version.",
  file: "If the client replaces this file later, the new file takes over. A file added as a new one stands beside it.",
  text: "If the client changes this note later, their new words take over.",
};
