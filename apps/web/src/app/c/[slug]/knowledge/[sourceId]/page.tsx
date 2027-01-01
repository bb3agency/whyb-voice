"use client";

import { use } from "react";

import { SourceScreen } from "./SourceScreen";

/** `/c/{slug}/knowledge/{id}`: one file, photo, web page or website, or the notes. */
export default function SourcePage({ params }: { params: Promise<{ slug: string; sourceId: string }> }) {
  const { sourceId } = use(params);
  // Another source is another page: nothing typed or opened on the last one is carried over.
  return <SourceScreen key={sourceId} sourceId={sourceId} />;
}
