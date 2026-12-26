"use client";

import { ProblemNotice, Skeleton } from "@/components/ui";
import { useKbPreview } from "@/lib/api/admin";

/** What one version says, part by part, because part by part is how it is retrieved and read aloud. */
export function SourceWords({ slug, sourceId }: { slug: string; sourceId: string }) {
  const preview = useKbPreview(slug, sourceId);
  if (preview.isLoading) return <Skeleton rows={2} />;
  if (preview.error || !preview.data) {
    // A paused query (offline) is neither loading nor failed: an empty list there would show an
    // operator a source with no words and invite a decision on that evidence.
    return (
      <ProblemNotice
        what="The preview did not load."
        error={preview.error ?? new Error("No answer came back.")}
        onRetry={() => preview.refetch()}
      />
    );
  }
  return (
    <ol className="list-decimal space-y-2 border-l-2 border-line pl-8 text-body text-ink marker:text-ink-faint">
      {preview.data.map((chunk) => (
        <li key={chunk.idx} className="[overflow-wrap:anywhere]">
          {chunk.content}
        </li>
      ))}
    </ol>
  );
}
