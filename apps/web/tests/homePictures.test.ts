import { describe, expect, it } from "vitest";

import { clientNavigation, inAccountWords, sidebarEntries, withBookings } from "@/lib/clientNav";
import { ownWordsOf } from "@/lib/ownWords";

import shown from "./fixtures/homePicturesMenu.json";

/**
 * The home page's pictures of the console are photographs, so no other test can read them. The
 * script that takes them (`scripts/home-pictures.mjs`) writes down the menu they show: once the
 * console's own menu says something else, the pictures are of a console nobody has.
 */
describe("the home page's pictures of the console", () => {
  it("show the menu the console has now", () => {
    expect(shown, "Take the pictures again: scripts/home-pictures.mjs").toEqual(
      // They show a business that calls its people leads and keeps no bookings here.
      sidebarEntries(
        inAccountWords(withBookings(clientNavigation("sri-clinic"), "sri-clinic", false), "sri-clinic", ownWordsOf({ person: "lead", people: "leads" })),
      ).map((entry) => entry.label),
    );
  });
});
