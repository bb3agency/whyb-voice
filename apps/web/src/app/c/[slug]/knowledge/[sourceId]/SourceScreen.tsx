"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice, RestrictionNote, SECONDARY_BUTTON } from "@/components/ui";
import { useWriteAccess, type WriteAccess } from "@/lib/api/hooks";
import { useKbNotes, useKbUploads } from "@/lib/api/kb";
import { useKbSites } from "@/lib/api/knowledgeReading";
import { useClientRealm } from "@/lib/api/session";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";

import { RecordLoading } from "../../ClientPageTop";
import { StillInScripts } from "../KnowledgeNotices";
import { NOTES_PAGE } from "../SourceCards";
import { NotesList } from "../NotesList";
import { useSourceHref } from "../sourceActions";
import { SitePage } from "./SitePage";
import { UploadPage } from "./UploadPage";

/** The list every source is opened from. */
export function useKnowledgeHome(): { href: string; label: string } {
  const { session, href } = useClientRealm();
  return { href: href(`/c/${session.orgSlug}/knowledge`), label: "What they know" };
}

/**
 * ONE SOURCE, ON A PAGE OF ITS OWN: what it says in short, what is missing from it, whether agents use
 * it, and every word we hold. What the owner reads here is what Pip reads with `knowledge_open`.
 *
 * It is found in the lists Knowledge already holds, so opening a card asks the server for nothing
 * twice, and what its page says is what its card said.
 */
export function SourceScreen({ sourceId }: { sourceId: string }) {
  const { session } = useClientRealm();
  const write = useWriteAccess(session, "kb:write", "change your knowledge");
  return sourceId === NOTES_PAGE ? <NotesPage write={write} /> : <FileOrSite sourceId={sourceId} write={write} />;
}

function FileOrSite({ sourceId, write }: { sourceId: string; write: WriteAccess }) {
  const { session } = useClientRealm();
  const home = useKnowledgeHome();
  const sourceHref = useSourceHref();
  const router = useRouter();
  const uploads = useKbUploads(session);
  const sites = useKbSites(session);
  // Removed here, it leaves the lists before the page does.
  const [left, setLeft] = useState(false);

  const site = sites.data?.find((one) => one.id === sourceId);
  const upload = uploads.data?.find((one) => one.id === sourceId);
  const within = upload?.site_id ? sites.data?.find((one) => one.id === upload.site_id) : undefined;
  const back = within ? { href: sourceHref(within.id), label: within.host } : home;
  const leave = (to: string) => {
    setLeft(true);
    router.replace(to);
  };

  useCopilotSurface({
    route: "/c/{slug}/knowledge/{sourceId}",
    title: "One file, page or website in Knowledge",
    realm: "client",
    fields: [],
    facts: [
      {
        key: "name",
        label: "What is open",
        value: site?.host ?? upload?.name ?? (uploads.isPending || sites.isPending ? "still loading" : "nothing with this address"),
      },
    ],
    apply: noFill,
  });

  if (upload && uploads.data) {
    return (
      <UploadPage
        upload={upload}
        back={back}
        write={write}
        stale={<ReadAgainFailed what="It did not load again." read={uploads} />}
        onRemoved={() => leave(back.href)}
        onReplaced={(next) => router.replace(sourceHref(next.id))}
      />
    );
  }
  if (site) {
    return (
      <SitePage
        site={site}
        uploads={uploads.data}
        pagesRead={uploads}
        back={home}
        write={write}
        stale={<ReadAgainFailed what="It did not load again." read={sites} />}
        onRemoved={() => leave(home.href)}
      />
    );
  }
  // A list kept from another page may be older than this source (a link to one just added): what is not in
  // it is called gone only once it has been read again.
  const looking = [uploads, sites].some((read) => read.isPending || (read.isFetching && !read.isFetchedAfterMount));
  if (left || looking) return <RecordLoading list="knowledge" />;
  const failed = uploads.error ?? sites.error;
  return (
    <Top back={home} title={failed ? "Did not load" : "Not here any more"}>
      {failed ? (
        <ProblemNotice
          what="Your files and websites did not load."
          error={failed}
          onRetry={() => {
            if (uploads.error) void uploads.refetch();
            if (sites.error) void sites.refetch();
          }}
        />
      ) : (
        <div className="flex flex-col items-start gap-3">
          <p className="text-body text-ink">It was removed, or a newer one took its place.</p>
          <button type="button" className={SECONDARY_BUTTON} onClick={() => router.push(home.href)}>
            See what they know
          </button>
        </div>
      )}
    </Top>
  );
}

function Top({ back, title, children }: { back: { href: string; label: string }; title: string; children: ReactNode }) {
  return (
    <>
      <PageTop back={back} title={title} />
      <PageStack>
        <Panel>{children}</Panel>
      </PageStack>
    </>
  );
}

/** The longer notes typed before facts could be written one by one, with the removed ones to put back. */
function NotesPage({ write }: { write: WriteAccess }) {
  const { session } = useClientRealm();
  const notes = useKbNotes(session);
  const home = useKnowledgeHome();
  if (notes.isPending) return <RecordLoading list="knowledge" />;
  return (
    <>
      <PageTop back={home} title="Notes" summary="Longer notes you wrote. Every agent can use them." />
      <PageStack>
        <StillInScripts />
        <RestrictionNote reason={write.reason} />
        <ReadAgainFailed what="Your notes did not load again." read={{ error: notes.data ? notes.error : null, refetch: notes.refetch }} />
        <Panel>
          {!notes.data ? (
            <ProblemNotice what="Your notes did not load." error={notes.error ?? new Error("No answer yet.")} onRetry={() => void notes.refetch()} />
          ) : notes.data.notes.length === 0 ? (
            <p className="text-body text-ink-muted">You have no notes.</p>
          ) : (
            <NotesList notes={notes.data.notes} canWrite={write.allowed} />
          )}
        </Panel>
      </PageStack>
    </>
  );
}
