import { notFound } from "next/navigation";

/**
 * An address under the operator console that names no screen. Matched here so the not-found page
 * stands inside the console, with its menu: an address no route matches gets the site's own.
 */
export default function MissingAdminPage() {
  notFound();
}
