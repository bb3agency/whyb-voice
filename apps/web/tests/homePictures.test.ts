import { describe, expect, it } from "vitest";

import { clientNavigation, sidebarEntries, withBookings } from "@/lib/clientNav";

import shown from "./fixtures/homePicturesMenu.json";

/**
 * The home page's pictures of the console are photographs, so no other test can read them. The
 * script that takes them (`scripts/home-pictures.mjs`) writes down the menu they show: once the
 * console's own menu says something else, the pictures are of a console nobody has.
 */
describe("the home page's pictures of the console", () => {
  it("show the menu the console has now", () => {
    expect(shown, "Take the pictures again: scripts/home-pictures.mjs").toEqual(
      // They show a business that keeps no bookings here, as most do.
      sidebarEntries(withBookings(clientNavigation("sri-clinic"), "sri-clinic", false)).map((entry) => entry.label),
    );
  });
});
