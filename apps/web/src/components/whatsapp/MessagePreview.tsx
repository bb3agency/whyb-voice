"use client";

/**
 * A WhatsApp message as the customer reads it: the title, the words with their bold and line
 * breaks, the small last line and the button. Drawn in this site's own look, as `ChatProfile` is,
 * so it reads as a preview and not as a chat.
 *
 * The details are shown filled with their examples and lightly marked, so the owner sees at once
 * which words change for each customer.
 */

import { ExternalLink, Phone, Reply } from "lucide-react";

import { mark, runsOf, type Detail, type MessageDraft } from "@/lib/whatsappMessage";

/** Put around a detail's example and taken out again as it is drawn: no keyboard types them. */
const OPEN = "\u2068";
const SHUT = "\u2069";

function Words({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\u2068[^\u2069]*\u2069)/).map((part, i) =>
        part.startsWith(OPEN) ? (
          <span key={i} className="rounded bg-brand/10 px-0.5 dark:bg-white/10">
            {part.slice(1, -1)}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** A message's words with WhatsApp's own bold, italic and struck-through, and its line breaks. */
export function StyledWords({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap">
      {text.split("\n").map((line, i) => (
        <span key={i}>
          {i > 0 && "\n"}
          {runsOf(line).map((run, k) => (
            <span
              key={k}
              className={`${run.bold ? "font-semibold" : ""} ${run.italic ? "italic" : ""} ${run.strike ? "line-through" : ""}`}
            >
              <Words text={run.text} />
            </span>
          ))}
        </span>
      ))}
    </p>
  );
}

export function MessagePreview({
  draft,
  details,
  label = "Your customer will read",
}: {
  draft: MessageDraft;
  details: readonly Detail[];
  label?: string | null;
}) {
  const body = details.reduce(
    (text, d) => text.replaceAll(mark(d.label), `${OPEN}${d.example || d.label}${SHUT}`),
    draft.message.trim(),
  );
  return (
    <figure className="min-w-0">
      {label && <figcaption className="mb-2 text-meta font-semibold text-ink-muted">{label}</figcaption>}
      <div className="overflow-hidden rounded-card rounded-tl-sm border border-line bg-success-soft">
        <div className="space-y-1 px-3 py-2.5 text-body text-ink [overflow-wrap:anywhere]">
          {draft.title.trim() && <p className="font-semibold">{draft.title.trim()}</p>}
          {body ? (
            <StyledWords text={body} />
          ) : (
            <p className="text-ink-muted">Your message shows here.</p>
          )}
          {draft.footer.trim() && <p className="text-meta text-ink-muted">{draft.footer.trim()}</p>}
        </div>
        {draft.button?.kind === "replies" &&
          draft.button.texts.map((text, i) => (
            <p
              key={i}
              className="flex items-center justify-center gap-2 border-t border-line px-3 py-2 text-body font-semibold text-brand-strong dark:text-brand-bright"
            >
              <Reply aria-hidden className="h-4 w-4 shrink-0" />
              <span className="min-w-0 truncate">{text.trim() || "Button"}</span>
            </p>
          ))}
        {draft.button && draft.button.kind !== "replies" && (
          <p className="flex items-center justify-center gap-2 border-t border-line px-3 py-2 text-body font-semibold text-brand-strong dark:text-brand-bright">
            {draft.button.kind === "call" ? (
              <Phone aria-hidden className="h-4 w-4 shrink-0" />
            ) : (
              <ExternalLink aria-hidden className="h-4 w-4 shrink-0" />
            )}
            <span className="min-w-0 truncate">{draft.button.text.trim() || "Button"}</span>
          </p>
        )}
      </div>
    </figure>
  );
}
