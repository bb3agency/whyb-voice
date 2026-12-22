import { notFound } from "next/navigation";

/**
 * An address under a business that names no screen. Matched here so the not-found page stands
 * inside the console, with its menu: an address no route matches gets the site's own, which has none.
 */
export default function MissingPage() {
  notFound();
}
