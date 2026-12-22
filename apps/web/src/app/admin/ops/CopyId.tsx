import { CopyButton } from "@/components/interior/copy-button";

/** A machine id an operator may have to quote: small, whole, and with its own copy button. */
export function CopyId({ id, label }: { id: string; label: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="min-w-0 font-mono text-meta [overflow-wrap:anywhere]">{id}</span>
      <CopyButton value={id} label={label} />
    </span>
  );
}
