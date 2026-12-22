/** The column a value belongs to, said above it on a phone, where these tables are stacked. */
export function StackedName({ children }: { children: string }) {
  return (
    <span aria-hidden className="block text-sm font-semibold text-ink-muted sm:hidden">
      {children}
    </span>
  );
}
