import type { ConfigField } from "@/lib/api/opsConfig";
import { lookup } from "@/lib/lookup";

import { controlKind, draftOf, isTypedList } from "./configControl";

/** The pale example in an empty box, by the shape of the answer, for a setting the server sends none for. */
const BY_KIND: Record<string, string> = {
  url: "https://api.example.com",
  email: "name@example.com",
  phone_in: "90000 00001",
  phone: "90000 00001",
};

export function exampleFor(field: ConfigField): string | null {
  const own = field.control.placeholder;
  if (own) return own;
  const byKind = lookup(BY_KIND, controlKind(field));
  if (byKind) return byKind;
  const shipped = field.default === null || field.default === undefined ? "" : draftOf(field, field.default);
  return shipped && !isTypedList(field) ? shipped : null;
}
