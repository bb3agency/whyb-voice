import { forbiddenReason, isForbidden } from "@/app/admin/withheld";
import type { ConfigField, ConfigList } from "@/lib/api/opsConfig";

/**
 * The read of the platform configuration, and one field's concurrency token. How a value
 * is shown and edited lives in `configControl.ts`.
 */

/**
 * The read, as a type rather than as discipline (§52): loading is not empty, a failure is
 * not a table of defaults, and a 403 is a settled refusal rather than an outage.
 */
export type ConfigState =
  | { status: "loading" }
  | { status: "unreadable" }
  | { status: "forbidden"; said: string | null }
  | { status: "read"; config: ConfigList };

export function configState(query: {
  data: ConfigList | undefined;
  error: unknown;
  isLoading: boolean;
}): ConfigState {
  // The 403 before the generic failure: `GET /v1/ops/config` carries `platform:config`
  // exactly as the PUT does, and "we could not read it" with a retry beside it is the
  // sentence for an outage — this one is settled.
  if (isForbidden(query.error)) {
    return { status: "forbidden", said: forbiddenReason(query.error) };
  }
  // A list once read stays when a later read fails, under a notice that it is from before: a form
  // may be open in it, and every write is refused if the value has moved (`etagOf`).
  if (query.data) return { status: "read", config: query.data };
  return { status: query.error ? "unreadable" : "loading" };
}

/**
 * This key's concurrency token, or `null` when the API did not send one.
 *
 * `null` is NOT `"0"`: `"0"` is a real token meaning "no row is stored", while an absent
 * field means an API that predates the precondition and refuses every write with 428. The
 * row offers no form at all for the second, rather than a form whose only outcome is that
 * refusal.
 */
export function etagOf(field: ConfigField): string | null {
  return typeof field.etag === "string" && field.etag.length > 0 ? field.etag : null;
}

/** The tag of a setting nobody has stored (`ConfigField.etag` on the server). */
const NOTHING_STORED = '"0"';

/** A value is stored and this release does not accept it, such as a model its maker switched off. */
export function storedIsIgnored(field: ConfigField): boolean {
  const tag = etagOf(field);
  return field.editable && field.source === "default" && tag !== null && tag !== NOTHING_STORED;
}

/** Whether a stored value can be taken away: there is a row, and a default to fall back to. */
export function canReset(field: ConfigField): boolean {
  return field.editable && field.has_default && (field.source === "db" || storedIsIgnored(field));
}

/** "Clear" when the default is no value at all, otherwise "Reset to default". */
export function resetLabel(field: ConfigField): string {
  return field.default === null || field.default === "" ? "Clear" : "Reset to default";
}
