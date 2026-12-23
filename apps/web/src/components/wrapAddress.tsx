import { Fragment } from "react";

/** After a web address's slashes; after an email's "@" and before its dots. */
const JOINTS = { web: /(?<=\/)(?!\/)/, email: /(?<=@)|(?=\.)/ } as const;

/** The longest part that still fits on one line of the narrowest column each is drawn in. */
const FITS = { web: 24, email: 18 } as const;

/**
 * An email or web address that breaks only where a reader pauses, never at a hyphen or inside a
 * word. An address with a part too long for a line may break anywhere, or it would run out of its
 * box. It stays one piece of text to copy and to a screen reader.
 */
export function WrapAddress({ children, kind = "email" }: { children: string; kind?: keyof typeof JOINTS }) {
  const parts = children.split(JOINTS[kind]);
  const whole = parts.length > 1 && parts.every((part) => part.length <= FITS[kind]);
  return (
    <span className={whole ? "whitespace-nowrap [&>wbr]:whitespace-normal" : "[overflow-wrap:anywhere]"}>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? <wbr /> : null}
          {part}
        </Fragment>
      ))}
    </span>
  );
}
