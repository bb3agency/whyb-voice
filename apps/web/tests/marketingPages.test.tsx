import { cleanup, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import IndustriesPage, { metadata as industriesMetadata } from "@/app/industries/page";
import PricingPage from "@/app/pricing/page";
import ResourcesPage from "@/app/resources/page";
import RoiPage from "@/app/roi/page";
import { computeRoi } from "@/lib/roi";
import SecurityPage from "@/app/security/page";
import SolutionsPage from "@/app/solutions/page";
import { fetchPublicRateCard } from "@/lib/api/rateCard";
import { firstCallCost } from "@/lib/sampleCall";
import WhyWhybPage from "@/app/why-whyb-voice/page";
import { LEGAL_DOCUMENTS } from "@/lib/legal";
import { WHERE_IT_RUNS, SHOWN_RULES } from "@/lib/marketing/compliance";
import { INDUSTRIES } from "@/lib/marketing/industries";

import { headlineVoice, minuteRate, packMinutes, RATE_CARD_TIMEOUT_MS, VOICE_TIERS, voiceNotOffered } from "@/lib/api/rateCard";

import { RATE_CARD, RATE_CARD_ROUTES } from "./fixtures/rateCard";
import { noReply, stillLoading, stubApi } from "./harness";

/** The price of a minute, to the paisa as every client screen prints it: `"6.0000"` → `"₹6.00"`. */
function formatRateForTest(rate: string): string {
  return `₹${Number(rate).toFixed(2)}`;
}

/** `"50000.00"` → `"₹50,000"`: a whole amount drops its paise. */
function formatAmountForTest(amount: string): string {
  const whole = Number(amount.split(".")[0]).toLocaleString("en-IN");
  return `₹${whole}`;
}

/**
 * The seven interior marketing pages, held to the homepage's rules.
 *
 * `publicLanding.test.tsx` guards `/` and is where the doctrine is written down. This file
 * is the same doctrine over the pages that were added around it, and it exists because the
 * failure mode is precisely that the rules were understood to apply to the homepage: a
 * customer count, an invented price or a quality score is no less false three clicks in,
 * and the interior pages are the ones a buyer reads last and quotes back at you.
 *
 * The bans below are deliberately the SHAPES rather than the sentences. Copy on these pages
 * will be rewritten; what may not come back is a fabricated number, a borrowed statistic,
 * manufactured urgency, or proof we do not have.
 */

/**
 * `/pricing` and `/roi` are ASYNC server components since D-545 — they await the public
 * rate card so no price on the site is a number typed into the bundle. `element()` is
 * therefore awaited below, and the union is what lets the seven pages stay in one list
 * rather than splitting into a sync table and an async one that drift apart.
 */
const PAGES: readonly {
  name: string;
  element: () => React.ReactElement | Promise<React.ReactElement>;
  /** Floor on rendered `<main>` text, ~60% of what this page holds. See its use below. */
  minChars: number;
}[] = [
  // NOTE the two async entries are CALLED (`PricingPage()`) rather than elemented
  // (`<PricingPage />`). An element whose type is an async function is not a thenable:
  // awaiting it returns the element unchanged, React renders nothing, and every assertion
  // below fails against an empty container for a reason that has nothing to do with the
  // page. Calling it returns the promise of its tree, which is what `render` needs.
  {
    name: "/solutions",
    element: () => SolutionsPage(),
    minChars: 5200 /* renders 6989 */,
  },
  {
    name: "/industries",
    element: () => <IndustriesPage />,
    minChars: 3300 /* renders 4225 */,
  },
  {
    name: "/why-whyb-voice",
    element: () => <WhyWhybPage />,
    minChars: 1000 /* renders 1665 */,
  },
  {
    name: "/pricing",
    element: () => PricingPage(),
    minChars: 3700 /* renders 3931 */,
  },
  { name: "/roi", element: () => RoiPage(), minChars: 5600 /* renders 5809 */ },
  {
    name: "/security",
    element: () => <SecurityPage />,
    minChars: 4300 /* renders 4626 */,
  },
  {
    name: "/resources",
    element: () => ResourcesPage(),
    minChars: 2100 /* renders 3511 */,
  },
];

/** `<main>` only — the shared chrome names pages and legal documents, it claims nothing. */
function bodyText(container: HTMLElement): string {
  const main = container.querySelector("main");
  expect(main, "the page rendered no <main>").not.toBeNull();
  return main?.textContent ?? "";
}

/**
 * The page's assertions. A `#refusals` section (text quoting claims in order to refuse
 * them) is subtracted if a page carries one; none does today, so the bans run over the
 * full text.
 */
function assertedText(container: HTMLElement): string {
  const refusals = container.querySelector("#refusals");
  const full = bodyText(container);
  if (!refusals) return full;
  return full.replace(refusals.textContent ?? "", "");
}

describe("what the pages say about cost against hiring", () => {
  it("claims a tie only where the calculator finds one: a person's full day of calls", async () => {
    // At the calculator's own starting figures, ₹6 a minute, 26 days, one person for 100 calls.
    const cost = (callsPerDay: number) =>
      computeRoi({
        callsPerDay,
        avgMinutes: 2,
        workingDays: 26,
        callsPerAgentPerDay: 100,
        talkHoursPerDay: 5,
        basePerAgentInr: 21_240,
        loadedPerAgentInr: 32_000,
        whybPaisePerMin: 600,
      });
    expect(cost(100).whybPaise / cost(100).humanTotalPaise).toBeGreaterThan(0.9);
    expect(cost(20).whybPaise / cost(20).humanTotalPaise).toBeLessThan(0.25);
    stubApi(RATE_CARD_ROUTES);
    for (const element of [await WhyWhybPage(), await RoiPage()]) {
      const { container, unmount } = render(element);
      expect(container.textContent).not.toMatch(/low volume|few calls/i);
      expect(container.textContent).toMatch(/full day of calls|busy all day/);
      unmount();
    }
  });
});

describe("every marketing page", () => {
  it.each(PAGES)(
    "$name is a complete, single-headed document",
    async ({ element, minChars }) => {
      stubApi(RATE_CARD_ROUTES);
      const { container } = render(await element());
      // One `<h1>`: these are documents, and a page with two of them (or none) has no
      // subject a screen-reader user can land on.
      expect(container.querySelectorAll("h1")).toHaveLength(1);
      // The shared chrome: a page rendered without it would have no way back to the rest of
      // the site, which is the defect that made the interior pages worth building at all.
      expect(container.querySelector("header")).not.toBeNull();
      expect(container.querySelector("footer")).not.toBeNull();
      expect(
        container.firstElementChild?.hasAttribute("data-marketing-root"),
      ).toBe(true);
      // Enough of a page to be worth serving. A stub that renders three cards and a heading
      // is the thing the founder ruled out, and it is invisible to every other assertion.
      //
      // PER PAGE, NOT ONE GLOBAL 1500 (9 Sep 2026). A revert-and-see-red during the content
      // cut GUTTED `/industries` to stubs and this assertion STAYED GREEN: that page renders
      // 4,225 characters and `/solutions` 6,989, so a single 1500 floor carried 2.8x and
      // 4.7x of headroom and would not have noticed a page cut to a quarter of itself. A
      // floor that only catches an EMPTY page is not a floor, it is a null check.
      //
      // Each figure is ~60% of what the page rendered after that cut: enough room for a
      // future editor to keep trimming honestly, not enough to hollow a page out by
      // accident. Raise one ONLY with the measurement that justifies it — the number is a
      // record of what the page was, so a silent bump is the drift this guard exists to
      // stop.
      expect(bodyText(container).length).toBeGreaterThan(minChars);
    },
  );

  it.each(PAGES)(
    "$name claims no customer, logo or testimonial",
    async ({ element }) => {
      stubApi(RATE_CARD_ROUTES);
      const { container } = render(await element());
      const text = assertedText(container);
      expect(text).not.toMatch(
        /trusted by|our customers say|case study|success story/i,
      );
      expect(text).not.toMatch(
        /\d+\+?\s*(businesses|clients|companies|customers)\b/i,
      );
      // Every image on the site is our own; a third-party logo is both a claim and a request
      // to a host we do not control.
      for (const img of container.querySelectorAll("img")) {
        expect(img.getAttribute("src") ?? "").toMatch(/^\/brand\//);
      }
    },
  );

  it.each(PAGES)("$name manufactures no urgency", async ({ element }) => {
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await element());
    const text = assertedText(container);
    expect(text).not.toMatch(
      /limited (time|offer|places?|spots?)|only \d+ (left|spots?)/i,
    );
    // `ends soon` and `ends today`, not a bare `ends in` — "an enquiry that ends in"
    // is ordinary English and a ban that fires on it is a ban somebody deletes.
    expect(text).not.toMatch(
      /act now|hurry|last chance|offer ends|ends (soon|today)\b/i,
    );
    expect(text).not.toMatch(
      /\bwait ?list\b|early bird|founding (member|client)s?/i,
    );
  });

  it.each(PAGES)(
    "$name offers no audio and calls nothing a recorded sample",
    async ({ element }) => {
      stubApi(RATE_CARD_ROUTES);
      const { container } = render(await element());
      // There is no call audio in this repository. A "hear a sample call" control would be a
      // button with nothing behind it, which is the same defect as a link to a route nobody
      // mounted. `/why-whyb-voice` names the phrase in order to REFUSE it, so the ban is on the
      // offer — an audio element or a play control — rather than on the words.
      expect(container.querySelector("audio")).toBeNull();
      expect(container.querySelector("video")).toBeNull();
    },
  );
});

/**
 * THE PRICING PAGE PUBLISHES NO MANAGED-PLAN NUMBER, AND THE BAN IS NOW SCOPED TO SAY SO.
 *
 * Commercial terms for a MANAGED plan are negotiated per client (D-11) and every money
 * column on `plans` is nullable with no default, so a managed rate typed onto this page is
 * a quote nobody can honour — invented by whoever was writing marketing copy, and worse
 * here than anywhere, because a price is the one claim a buyer relies on before they have
 * met anybody.
 *
 * The SELF-SERVE card is not that: it is fetched at request time from
 * `GET /v1/public/rate-card` and never typed into the bundle. So the ban runs against the
 * page WITHOUT `#self-serve` (D-545), and a second test asserts the figures inside that
 * section are the ones the API sent. A managed-plan figure anywhere still fails here.
 */
describe("the pricing page", () => {
  it("invents no figure — every rupee on the page came from the rate card", async () => {
    // A PROVENANCE BAN, NOT A LOCATION ONE. Requiring that no "₹" appear outside
    // `#self-serve` is the wrong shape twice over: it permits an invented figure INSIDE
    // that section, and forbids the real self-serve rate anywhere else — which is how the
    // page came to open with "Why there is no price on this page" while a published rate
    // sat below the fold.
    //
    // So: collect every rupee figure the page renders and require each to be one the API
    // sent.
    // A managed-plan rate typed into the copy fails this — there is no such figure in the
    // response and there cannot be, since every money column on `plans` is nullable with
    // no default. So does a hand-tuned "₹4.99" in the hero. And the real rate is free to
    // appear wherever it helps a buyer, which is the point.
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await PricingPage());
    const text = bodyText(container);

    // `minuteRate` is the page's own accessor, so the test cannot disagree with the page
    // about which field is which voice.
    const fromCard = new Set(
      [
        ...VOICE_TIERS.map((voice) => minuteRate(RATE_CARD, voice)),
      ]
        .map((rate) => formatRateForTest(rate))
        .concat(
          RATE_CARD.packs.map((pack) => formatAmountForTest(pack.amount_inr)),
        )
        .concat(
          RATE_CARD.worked_month.voices.flatMap((row) => [formatRateForTest(row.inr_per_min), formatAmountForTest(row.talk_inr)]),
        )
        // The hero's sample call: three minutes at the served price.
        .concat(formatAmountForTest(String(3 * Number(minuteRate(RATE_CARD, headlineVoice(RATE_CARD)))))),
    );
    // Per text node: a whole-rupee figure ("₹4") followed by a sibling's digits ("500 min")
    // would otherwise read as one figure in the concatenated text.
    const walker = document.createTreeWalker(container.querySelector("main") ?? container, NodeFilter.SHOW_TEXT);
    const rendered: string[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      rendered.push(...(node.textContent?.match(/₹[\d,]+(\.\d+)?/g) ?? []));
    }
    expect(text).toContain("₹");
    expect(rendered.length, "the page shows no price at all").toBeGreaterThan(
      0,
    );
    for (const figure of rendered) {
      expect(fromCard, `₹ figure not in the rate card: ${figure}`).toContain(
        figure,
      );
    }

    // Rupees are not the only way to write money, and a bare "5 per minute" would slip
    // past the scan above.
    expect(text).not.toMatch(/\bRs\.?\s*\d/i);
    expect(text).not.toMatch(/\b\d+\s*(lakh|crore)\b/i);

    // And it must still be USEFUL: the two facts a buyer needs are pinned rather than
    // merely permitted.
    expect(text).toMatch(/pay for talk time/i);
    expect(text).toMatch(/same for every client/i);
  });

  it("prints each voice's price once, and for every pack its amount and its minutes", async () => {
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await PricingPage());
    const selfServe = container.querySelector("#self-serve");
    const text = selfServe?.textContent ?? "";
    for (const voice of VOICE_TIERS) {
      const price = `${formatRateForTest(minuteRate(RATE_CARD, voice))} a minute`;
      expect(text.split(price), `${voice} is priced more than once`).toHaveLength(2);
    }
    // Counted per layout and per voice: a pack is a COLUMN from `md` up and a row on a phone
    // (D-559), so a card that rendered one voice twice or dropped a pack cannot pass.
    const columnHeadings = selfServe?.querySelectorAll(
      "[data-rate-layout='columns'] thead th[scope='col']",
    );
    const stackedRows = selfServe?.querySelectorAll("[data-rate-layout='rows'] tbody tr");
    expect(columnHeadings).toHaveLength(RATE_CARD.packs.length * VOICE_TIERS.length);
    expect(stackedRows).toHaveLength(RATE_CARD.packs.length * VOICE_TIERS.length);
    for (const pack of RATE_CARD.packs) {
      expect(text).toContain(formatAmountForTest(pack.amount_inr));
      for (const voice of VOICE_TIERS) {
        expect(text).toContain(`${packMinutes(pack, voice).toLocaleString("en-IN")} min`);
      }
    }
    // No price sits in a table, where it would read as the price of one pack.
    for (const table of selfServe?.querySelectorAll("table") ?? []) {
      expect(table.textContent).not.toMatch(/a minute|per min|rate/i);
    }
  });

  it("says nowhere on the priced pages that a bigger pack is cheaper", async () => {
    stubApi(RATE_CARD_ROUTES);
    for (const page of [PricingPage, RoiPage, ResourcesPage]) {
      const { container, unmount } = render(await page());
      // The `/pricing` headline's "from" is across the two voices, and its figure is pinned below.
      if (page === PricingPage) container.querySelector("h1")?.remove();
      expect(bodyText(container)).not.toMatch(
        /\bfrom ₹|starts at|down to|comes? down|lowest rate|best rate|best value|save more|cheaper pack|cheapest pack|list rate|volume price|₹[\d,]+ pack/i,
      );
      unmount();
    }
  });

  it("names the voices the API named, and never their vendors", async () => {
    // THE PROVENANCE RULE, APPLIED TO A NAME (founder, 7 Sep 2026). A client buys a named
    // voice quality; which vendor speaks it is ours to change without a client-visible
    // rename, so the two names are defined once in `billing/rates.py::VOICE_TIER_LABELS`
    // and travel on the card. A name typed into the page would pass any assertion written
    // against the real labels, so the card handed in here carries DIFFERENT ones: if the
    // page prints these, it is rendering what it was sent.
    stubApi({
      "/v1/public/rate-card": {
        ...RATE_CARD,
        clear_tier_label: "Everyday",
        studio_tier_label: "Concert",
      },
    });
    const { container } = render(await PricingPage());
    const text = bodyText(container);
    // THE SWITCH AND THE CAPTIONS, by position rather than by substring. This used to read
    // the column headings, which is where the two names sat when a voice WAS a column; the
    // voice is now the thing the whole table is about (D-559), so its name is on the
    // control that selects it and in each table's caption — and both are checked, because
    // a caption naming one voice over the other voice's figures is the failure a substring
    // match on the page text could never see.
    const positions = [
      ...container.querySelectorAll("#self-serve fieldset label"),
    ].map((label) => label.firstElementChild?.textContent);
    expect(positions).toEqual(["Everyday voice", "Concert voice"]);
    const captions = [...container.querySelectorAll("#self-serve caption")].map(
      (caption) => caption.textContent,
    );
    expect(captions.filter((text) => text?.includes("Everyday"))).toHaveLength(
      2,
    );
    expect(captions.filter((text) => text?.includes("Concert"))).toHaveLength(
      2,
    );
    // And in the prose, which quotes the same two names.
    expect(text).toContain("Everyday");
    expect(text).toContain("Concert");
    // Nothing prints the names this deployment's API happens to send today: a page holding
    // its own copy of them would pass every assertion above except this one.
    expect(text).not.toMatch(/\bClear\b|\bStudio\b/);
    // And no vendor's name anywhere on the page — the failure this rule exists for is a
    // tier called "Sarvam" or "Cartesia" in copy somebody wrote from the field names.
    expect(text).not.toMatch(/clear|studio|sonic/i);
  });

  it("says a voice is not open on its switch, and why once, above that voice's packs", async () => {
    const notice = "Not open yet: we are still confirming what this voice costs to run.";
    stubApi({
      "/v1/public/rate-card": { ...RATE_CARD, voice_not_offered: "clear", voice_not_offered_notice: notice },
    });
    const { container } = render(await PricingPage());
    const card = container.querySelector("#self-serve") as HTMLElement;
    expect([...card.querySelectorAll("label")].map((l) => /Not open yet/.test(l.textContent ?? ""))).toEqual(
      [...card.querySelectorAll("label")].map((l) => /Clear/.test(l.textContent ?? "")),
    );
    expect(card.textContent?.split(notice)).toHaveLength(2);
  });

  it("shows no price at all when the rate card cannot be loaded", async () => {
    // The honest state, and the reason it is asserted: a page that fell back to a typed
    // constant would look identical to a working one while quoting a rate nobody set.
    stubApi({ "/v1/public/rate-card": noReply() });
    const { container } = render(await PricingPage());
    const selfServe = container.querySelector("#self-serve");
    const text = selfServe?.textContent ?? "";
    expect(text).toMatch(/could not be loaded/i);
    expect(text).not.toContain("₹");
    expect(selfServe?.querySelector("table")).toBeNull();
  });

  it.each([
    ["a price of nothing", { from_studio_inr_per_min: "0.0000" }],
    ["a pack at a price of nothing", { packs: [{ ...RATE_CARD.packs[0], studio_inr_per_min: "0.0000" }] }],
    ["minutes below zero", { packs: [{ ...RATE_CARD.packs[0], clear_minutes: -4 }] }],
    ["a fee that is not a price", { platform_fee_inr_per_month: "n/a" }],
    ["half a worked month", { worked_month: { minutes: 3000 } }],
  ])("shows no price when the card comes back with %s", async (_what, odd) => {
    stubApi({ "/v1/public/rate-card": { ...RATE_CARD, ...odd } });
    const { container } = render(await PricingPage());
    expect(container.querySelector("#self-serve")?.textContent).toMatch(/could not be loaded/i);
    expect(bodyText(container)).not.toMatch(/₹\d/);
  });

  it("draws the page without a price soon after asking a server that never answers", async () => {
    vi.useFakeTimers();
    try {
      stubApi({ "/v1/public/rate-card": stillLoading() });
      const page = PricingPage();
      await vi.advanceTimersByTimeAsync(RATE_CARD_TIMEOUT_MS);
      const { container } = render(await page);
      expect(container.querySelector("#self-serve")?.textContent).toMatch(/could not be loaded/i);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows no price when the card arrives without a name for a voice", async () => {
    // A card whose rates have no tier name is not a card this page can render honestly: it
    // would print two rate columns headed by nothing, or — worse — headed by a name typed
    // into the page. `isRateCard` refuses it at the seam, and the page takes the same
    // "could not be loaded" branch it takes for an unreachable API, which is the only
    // honest answer to "we cannot tell you what this rate is for".
    const unnamed: Record<string, unknown> = { ...RATE_CARD };
    delete unnamed.clear_tier_label;
    delete unnamed.studio_tier_label;
    stubApi({ "/v1/public/rate-card": unnamed });
    const { container } = render(await PricingPage());
    const text = container.querySelector("#self-serve")?.textContent ?? "";
    expect(text).toMatch(/could not be loaded/i);
    expect(text).not.toContain("₹");
  });

  it("quotes a price once outside the rate card, in the headline", async () => {
    // True figures said over and over read as several different prices, so the prose, which is
    // the page minus the card, may name each rupee figure ONCE.
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await PricingPage());
    let prose = bodyText(container);
    for (const part of container.querySelectorAll("#self-serve fieldset")) {
      prose = prose.replace(part.textContent ?? "", "");
    }
    const counted = new Map<string, number>();
    for (const figure of prose.match(/₹[\d,]+(\.\d{2})?/g) ?? []) {
      counted.set(figure, (counted.get(figure) ?? 0) + 1);
    }
    for (const [figure, times] of counted) {
      expect(times, `${figure} is quoted ${times} times outside the card`).toBe(1);
    }
  });

  it("headlines the price of each voice an agent can be put on today", async () => {
    const quoted = async (voice_not_offered: "clear" | "studio" | null) => {
      stubApi({ "/v1/public/rate-card": { ...RATE_CARD, voice_not_offered } });
      const { container, unmount } = render(await PricingPage());
      const radios = [...container.querySelectorAll<HTMLInputElement>("#self-serve input")];
      const seen = {
        title: container.querySelector("h1")?.textContent,
        voice: VOICE_TIERS[radios.findIndex((radio) => radio.defaultChecked)],
      };
      unmount();
      return seen;
    };
    const price = (voice: "clear" | "studio") => formatRateForTest(minuteRate(RATE_CARD, voice));
    // A voice the server holds back is never quoted.
    expect(await quoted("clear")).toEqual({ title: `${price("studio")} a minute`, voice: "studio" });
    expect(await quoted("studio")).toEqual({ title: `${price("clear")} a minute`, voice: "clear" });
    expect(await quoted(null)).toEqual({ title: `${price("clear")} or ${price("studio")} a minute`, voice: "studio" });
  });

  it("states one pricing model, with no negotiated plan and no setup fee (D-707)", async () => {
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await PricingPage());
    const text = bodyText(container);
    expect(text).toMatch(/our published price is the same with every pack\. there is no minimum/i);
    // One client may have agreed a lower price (D-1183), so no page says everyone pays this one.
    expect(text).not.toMatch(/nothing is negotiated|costs the same for every client/i);
    expect(text).toMatch(/no setup fee/i);
    expect(text).not.toMatch(/agreed with you|managed plan|retainer|included minutes/i);
    expect(text).not.toMatch(/the price is a conversation/i);
    // And no claim about how an ACCOUNT is opened: `self_serve_signup_enabled` decides that
    // at runtime and the homepage door is the one place that reads it.
    expect(text).not.toMatch(
      /opened by hand|rather than online|nothing to sign/i,
    );
  });

  it("does not say there is no platform fee when the card that states it was not read", async () => {
    stubApi({ "/v1/public/rate-card": noReply() });
    const { container } = render(await PricingPage());
    expect(container.querySelector("#platform-fee")?.textContent).toMatch(/could not be loaded/);
    expect(bodyText(container)).not.toMatch(/no (monthly )?platform fee/i);
  });

  it("quotes the monthly platform fee only from the live card, and none while it is off", async () => {
    stubApi(RATE_CARD_ROUTES);
    const off = render(await PricingPage());
    const offFee = off.container.querySelector("#platform-fee")?.textContent ?? "";
    expect(offFee).toMatch(/no monthly platform fee today/i);
    expect(offFee).not.toContain("₹");
    off.unmount();

    stubApi({
      ...RATE_CARD_ROUTES,
      "/v1/public/rate-card": { ...RATE_CARD, platform_fee_inr_per_month: "1999.00" },
    });
    const { container } = render(await PricingPage());
    const fee = container.querySelector("#platform-fee")?.textContent ?? "";
    expect(fee).toContain("₹1,999 a month");
    expect(fee).toMatch(/never taken from your calling credit/i);
    expect(fee).toMatch(/incoming calls keep being answered/i);
  });

  it("prices recorded messages in full view, from the card alone (D-1361)", async () => {
    stubApi({
      ...RATE_CARD_ROUTES,
      "/v1/public/rate-card": { ...RATE_CARD, played_message_step_inr: "0.75", played_message_step_seconds: 30 },
    });
    const now = render(await PricingPage());
    // Under the heading, not in a fold.
    const words = now.getByText("Recorded messages: ₹0.75 for each started 30 seconds.");
    expect(words.closest("details")).toBeNull();
    now.unmount();

    // An operator's change is what the page says next.
    stubApi({
      ...RATE_CARD_ROUTES,
      "/v1/public/rate-card": { ...RATE_CARD, played_message_step_inr: "1.10", played_message_step_seconds: 15 },
    });
    const changed = render(await PricingPage());
    expect(changed.getByText("Recorded messages: ₹1.10 for each started 15 seconds.")).toBeTruthy();
    changed.unmount();

    // A card that does not say it is not given a figure.
    stubApi(RATE_CARD_ROUTES);
    const without = render(await PricingPage());
    expect(bodyText(without.container)).not.toContain("Recorded messages");
  });

  it("never says a number is free, and quotes its monthly fee only from the attested price (D-665, D-944)", async () => {
    stubApi(RATE_CARD_ROUTES);
    const unpriced = render(await PricingPage());
    const unpricedText = bodyText(unpriced.container);
    expect(unpricedText).not.toMatch(/not per number|numbers configured/i);
    expect(unpricedText).toMatch(/phone numbers have a monthly fee/i);
    expect(unpricedText).toMatch(/shown before you buy/i);
    unpriced.unmount();

    stubApi({
      ...RATE_CARD_ROUTES,
      "/v1/public/rate-card": { ...RATE_CARD, number_inr_per_month: "250.00" },
    });
    const whole = render(await PricingPage());
    expect(bodyText(whole.container)).toMatch(/each phone number is ₹250 a month/i);
    whole.unmount();

    // A fee with paise reads exactly what is charged, never rounded to one decimal.
    stubApi({
      ...RATE_CARD_ROUTES,
      "/v1/public/rate-card": {
        ...RATE_CARD,
        number_inr_per_month: "399.75",
        platform_fee_inr_per_month: "1999.75",
      },
    });
    const { container } = render(await PricingPage());
    expect(bodyText(container)).toMatch(/each phone number is ₹399\.75 a month/i);
    expect(container.querySelector("#platform-fee")?.textContent ?? "").toContain(
      "₹1,999.75 a month",
    );
  });

  /**
   * THE CLIENT HOLDS THE VOICE CONTROL, AND THE PAGE MAY NOT SAY OTHERWISE (D-586,
   * superseding D-21 for the `live` lane): `PATCH /v1/agents/{agent_id}/voice` is a
   * CLIENT-realm door, `agents:write` sits on `owner` AND `staff`, and the picker is on
   * the client's own agent screen (`app/c/[slug]/agents/panels/delivery.tsx`).
   *
   * Sending the buyer to an account manager describes a self-serve product as one with a
   * support queue in front of a control they will actually hold, and understating what is
   * bought is still a misdescription — which is why it is a pricing-page defect.
   *
   * Asserted in BOTH directions, so neither that sentence nor an over-claim returns.
   * `tests/voiceChoiceIsTheClients.test.ts` holds the same rule across every client-facing
   * root at once; this one keeps it on the page the buyer reads first.
   */
  it("says the buyer chooses the voice themselves, as D-586 made true", async () => {
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await PricingPage());
    const text = bodyText(container);
    expect(text).toMatch(/you choose it yourself/i);
    // The per-agent fact is the load-bearing half and must survive the correction.
    expect(text).toMatch(/set per agent/i);
    // And the withdrawn claim may not come back. `account manager` is the whole guard: it
    // is the only phrase on this page that routes a buyer to a person, and a broader
    // pattern (`/tell (your|us)/`) fails on the closing CTA's legitimate "Tell us what
    // your callers ring about" — a guard that fires on correct copy gets deleted.
    expect(text).not.toMatch(/account manager/i);
  });

  /**
   * THE VOICE SWITCH (D-559), and the four properties that make it worth having.
   *
   * The founder asked for the packs as COLUMNS and one voice at a time, so the card
   * carries a control now — the first one on any marketing page. It is two radios and two
   * labels styled through Tailwind's `peer` variant, with NO JavaScript, and every
   * assertion below is about a property that would be silently lost by "improving" it into
   * a `useState` toggle:
   *
   *  1. it is a real radio GROUP, so the platform announces the change and the arrow keys
   *     move within it;
   *  2. each input has a real name, from the card rather than from this file;
   *  3. one position is selected in the SERVED HTML, so the page is complete before any
   *     bundle runs;
   *  4. both voices' figures are in the document, so the other ladder is a keypress away
   *     and nothing has to be fetched to see it.
   */
  describe("the voice switch", () => {
    it("is a labelled radio group with one position already selected", async () => {
      stubApi({
        "/v1/public/rate-card": {
          ...RATE_CARD,
          clear_tier_label: "Everyday",
          studio_tier_label: "Concert",
        },
      });
      const { container } = render(await PricingPage());
      const fieldset = container.querySelector("#self-serve fieldset");
      expect(fieldset, "the rate card renders no group").not.toBeNull();
      // The group is NAMED for a screen reader, and named by us — the legend is the only
      // string here that is ours to write, because it is about the control rather than
      // about a voice.
      expect(fieldset?.querySelector("legend")?.textContent).toBe(
        "Show packs for",
      );

      const radios = [
        ...container.querySelectorAll<HTMLInputElement>("#self-serve input"),
      ];
      expect(radios).toHaveLength(VOICE_TIERS.length);
      // ONE group, so the two are mutually exclusive and the arrow keys move between them.
      // Two different `name`s would render two independent checkboxes-in-radio-clothing,
      // which looks identical and behaves nothing like it.
      expect(new Set(radios.map((input) => input.name)).size).toBe(1);
      for (const input of radios) expect(input.type).toBe("radio");
      // Exactly one is checked IN THE MARKUP. A switch whose default state arrives with the
      // JavaScript would render a rate card with no rates on it for the first paint, and
      // none at all if the bundle never came.
      expect(radios.filter((input) => input.defaultChecked)).toHaveLength(1);
      // The checked one is the voice the headline quotes, the one that can be bought.
      expect(radios[VOICE_TIERS.indexOf(headlineVoice(RATE_CARD))]?.defaultChecked).toBe(true);

      // Every control has a real name (UX-DOCTRINE §8.1), and the name is the card's,
      // never this page's — the relabelled fixture is what proves the second half.
      // The voice nobody can be put on yet says so in its own name.
      for (const [i, input] of radios.entries()) {
        const label = container.querySelector(`label[for="${input.id}"]`);
        expect(label, `no label points at ${input.id}`).not.toBeNull();
        expect(label?.textContent?.trim()).toMatch(
          VOICE_TIERS[i] === voiceNotOffered(RATE_CARD)
            ? /^(Everyday|Concert) voice ₹[\d.]+ a minute Not open yet$/
            : /^(Everyday|Concert) voice ₹[\d.]+ a minute$/,
        );
      }
    });

    it("holds both voices' packs in the document, one of them displayed", async () => {
      // The switch shows one voice's packs and the other is a keypress away — which is only true
      // if the second is already SERVED. This is the assertion that fails if somebody
      // "optimises" the hidden panel away and reaches for a client fetch to bring it back.
      stubApi(RATE_CARD_ROUTES);
      const { container } = render(await PricingPage());
      const text = container.querySelector("#self-serve")?.textContent ?? "";
      for (const pack of RATE_CARD.packs) {
        for (const voice of VOICE_TIERS) {
          expect(text).toContain(`${packMinutes(pack, voice).toLocaleString("en-IN")} min`);
        }
      }
      // The second voice's panel is hidden by the FIRST radio being checked, not by a
      // class that would also hide it when the second is selected. jsdom applies no
      // stylesheet, so this is asserted on the mechanism: the panel carries the
      // `peer-checked` variant that reveals it, and the panels follow both inputs in
      // document order — which is the whole of why the sibling combinator can reach them.
      const panels = [
        ...(container
          .querySelector("#self-serve fieldset")
          ?.querySelectorAll(":scope > div") ?? []),
      ];
      expect(panels).toHaveLength(VOICE_TIERS.length);
      expect(panels[0]?.className).toContain("peer-checked/voice2:hidden");
      expect(panels[1]?.className).toContain("peer-checked/voice2:block");
      const children = [
        ...(container.querySelector("#self-serve fieldset")?.children ?? []),
      ];
      expect(
        children.indexOf(panels[0] as Element),
        "a panel that precedes its radio can never be revealed by it",
      ).toBeGreaterThan(children.findIndex((node) => node.tagName === "INPUT"));
    });
  });

  it("sends the reader to the one place a real figure lives", async () => {
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await PricingPage());
    const hrefs = [...container.querySelectorAll("main a[href]")].map((a) =>
      a.getAttribute("href"),
    );
    expect(hrefs).toContain("/roi");
  });
});

/**
 * THE SECURITY PAGE REUSES THE CORRECTED COPY AND PUBLISHES NO SCORE.
 *
 * Both halves have been got wrong before. The residency paragraph has been narrowed four
 * times and then withdrawn as an India claim; it is held in `lib/marketing/compliance.ts`
 * so the homepage and this page cannot drift apart, and the assertion here is IDENTITY with
 * that constant rather than a substring match — a paraphrase is the failure to catch.
 *
 * The score half is the founder's instruction of 5 Sep 2026: nothing records a per-scenario
 * result, so nothing may render one. Not a percentage, not a rating, not a bar.
 */
describe("the security page", () => {
  it("carries the residency paragraph verbatim, and the sub-processor link with it", () => {
    stubApi({});
    const { container } = render(<SecurityPage />);
    expect(bodyText(container)).toContain(WHERE_IT_RUNS);
    const hrefs = [...container.querySelectorAll("main a[href]")].map((a) =>
      a.getAttribute("href"),
    );
    expect(hrefs).toContain("/legal/subprocessors");
  });

  it("links to every published legal document rather than paraphrasing one", () => {
    stubApi({});
    const { container } = render(<SecurityPage />);
    const hrefs = new Set(
      [...container.querySelectorAll("main a[href]")].map((a) =>
        a.getAttribute("href"),
      ),
    );
    for (const doc of LEGAL_DOCUMENTS) {
      expect(hrefs, `no link to /legal/${doc.slug}`).toContain(
        `/legal/${doc.slug}`,
      );
    }
  });

  it("lists the tested scenarios and scores none of them", () => {
    stubApi({});
    const { container } = render(<SecurityPage />);
    const text = bodyText(container);
    expect(text).toContain("A wrong number");
    expect(text).toContain("A silent line");
    // No score of any shape.
    expect(text).not.toMatch(/\d+(\.\d+)?\s*%/);
    expect(text).not.toMatch(/\d+\s*(\/|out of)\s*\d+/);
    expect(text).not.toMatch(/\bpass rate\b|\bscored?\s+\d/i);
    // And it says so, so the omission cannot be read as an oversight.
    expect(text).toMatch(/publish no score/i);
    // No certification, because we hold none.
    expect(text).not.toMatch(
      /\b(we are|whyb voice is)\b[^.]{0,40}\bcertified\b/i,
    );
  });
});

/**
 * THE FOUR VERTICALS KEEP EQUAL WEIGHT — the founder's decision of 5 Sep 2026, and the
 * reason `lib/marketing/industries.ts` gives every one of them the same fields.
 *
 * "Equal" is checked as STRUCTURE rather than as word count: every vertical must render its
 * question set, its example result and its suite statement, and clinics must not be the
 * only one with a full section. A page that quietly grew one trade richer than the others
 * would still pass a text-length check and would read exactly like a favourite.
 */
describe("the industries page", () => {
  it("is found in all of India, not in two of its states", () => {
    for (const words of [industriesMetadata.title, industriesMetadata.description]) {
      expect(String(words)).toContain("India");
      expect(String(words)).not.toMatch(/Andhra|Telangana/);
    }
  });

  it("gives all four verticals the same treatment", () => {
    stubApi({});
    const { container } = render(<IndustriesPage />);
    const text = bodyText(container);
    for (const industry of INDUSTRIES) {
      const section = container.querySelector(`#${industry.id}`);
      expect(section, `${industry.name} has no section`).not.toBeNull();
      const fields = [
        ...(section?.querySelectorAll("[data-seed-fields] li") ?? []),
      ].map((li) => li.textContent);
      expect(fields, `${industry.name} does not show its field list`).toEqual([
        ...industry.fields,
      ]);
      expect(section?.textContent).toContain(industry.advantage);
    }
    // The suite statement appears on all four, in one direction or the other — two
    // verticals have golden-transcript cases today (`cl_*`, `re_*`) and two do not.
    expect(
      text.match(/Tested on sample calls\./g),
    ).toHaveLength(2);
    expect(
      text.match(/Not yet tested on sample calls\./g),
    ).toHaveLength(2);
  });
});

/**
 * THE RESOURCES PAGE IS THE SITE'S OWN DICTIONARY, so a word that stopped being true there
 * is wrong in the place a buyer goes to look a word up.
 *
 * Three claims on it went stale under D-545/D-547 and each is pinned by the SHAPE of the
 * mistake rather than by the sentence that replaced it — copy will be rewritten, and a test
 * quoting a paragraph is a test somebody deletes rather than a rule somebody keeps:
 *
 *  1. it sent a reader to `/pricing` to be told nothing was printed there, while that page
 *     publishes a six-rung card with a rate on each of the two voices;
 *  2. its "Publishing" entry listed a change of VOICE among the things a client makes and
 *     publishes, and D-21 says the voice is ours (the console's own agent panel: "Changing
 *     it is still ours … which is why there is no control here");
 *  3. its wallet entry was one sentence about a balance running out, and said none of the
 *     three promises the credit actually carries.
 *
 * No figure is asserted, because none may appear: this page fetches no rate card, so every
 * rupee on it would be a number typed into the bundle.
 */
describe("the resources page", () => {
  /** The glossary as `{ term: detail }`: each word is a fold, opened by its name. */
  function glossary(container: HTMLElement): Map<string, string> {
    const entries = new Map<string, string>();
    for (const fold of container.querySelectorAll("#glossary details")) {
      const name = fold.querySelector("summary");
      entries.set(name?.textContent ?? "", name?.nextElementSibling?.textContent ?? "");
    }
    return entries;
  }

  it("keeps the addresses other pages hold for a word, each inside its own fold", async () => {
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await ResourcesPage());
    for (const id of ["term-callback", "term-wallet-and-credits", "term-spend-cap", "term-calling-check"]) {
      expect(container.querySelector(`#${id}`)?.closest("details"), id).toBeTruthy();
    }
  });

  it("does not send a reader to a price list to be told there is no price", async () => {
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await ResourcesPage());
    const text = bodyText(container);
    expect(text).not.toMatch(
      /no (figure|price|rate) is (printed|published|shown)/i,
    );
    expect(text).not.toMatch(/why there is no price/i);
    // And it still describes the page it links to, rather than dropping the sentence.
    expect(text).toMatch(/two voices/i);
  });

  it("says where the voice is changed, and keeps it out of the publish lane", async () => {
    // The client changes the voice themselves (D-586): `PATCH /v1/agents/{agent_id}/voice`
    // carries `agents:write` for `owner` and `staff`, with the picker at
    // `app/c/[slug]/agents/panels/delivery.tsx`. That sentence had five copies across the
    // client-facing roots; `tests/voiceChoiceIsTheClients.test.ts` reads all five at once.
    //
    // WHAT DOES NOT CHANGE IS THE PUBLISHING HALF, and the two are easy to conflate. A
    // voice write re-publishes a live agent INSIDE its own transaction (D-586), so a voice
    // is not one of the staged changes the publish button applies — listing it there would
    // be a different wrong answer to the same question.
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await ResourcesPage());
    const entries = glossary(container);
    const publishing = entries.get("Publishing");
    expect(publishing, "the Publishing entry is gone").toBeDefined();
    expect(publishing).not.toMatch(/voice/i);
    const voice = entries.get("Voice quality");
    expect(voice, "the glossary defines no voice quality").toBeDefined();
    expect(voice).toMatch(/you choose it yourself/i);
    expect(voice).not.toMatch(/account manager/i);
  });

  it("states no term for credit when the rate card cannot be read", async () => {
    stubApi({ "/v1/public/rate-card": noReply() });
    const { container } = render(await ResourcesPage());
    expect(glossary(container).get("Calling credit")).not.toMatch(/months/i);
  });

  it("states the three promises the credit carries", async () => {
    stubApi({ "/v1/public/rate-card": { ...RATE_CARD, credit_expiry_months: 18 } });
    const { container } = render(await ResourcesPage());
    const wallet = glossary(container).get("Calling credit") ?? "";
    // Rates frozen on the purchase, oldest purchase first, and the rate card's own term — the
    // same three the terms state (`lib/legal/terms.ts`, clause 6.1) and the console's panel does.
    expect(wallet).toMatch(/lasts 18 months/i);
    expect(wallet).not.toMatch(/never expires|does not expire/i);
    expect(wallet).toMatch(/oldest purchase first/i);
    expect(wallet).toMatch(/fixed for the life of that credit/i);
    // The one thing it may not say: that a bigger pack buys more credit: no pack grants a
    // bonus (D-547).
    expect(wallet).not.toMatch(/bonus|extra credit|free credit/i);
    // An exhausted balance silences answering too (`agents/service.reconcile_inbound_
    // answering`, D-551), as /pricing says; this entry once promised the opposite.
    expect(wallet).toMatch(/stop answering incoming calls/i);
    expect(wallet).not.toMatch(/never blocked/i);
  });
});

/**
 * ONE CALCULATOR, NOT TWO. `/roi` imports the same component the homepage renders rather
 * than forking it — two implementations of an arithmetic argument would agree on the day
 * they were written and disagree about money by the time anybody noticed.
 */
describe("the ROI page", () => {
  it("renders the shared calculator, once", async () => {
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await RoiPage());
    expect(container.querySelectorAll("[data-roi-calculator]")).toHaveLength(1);
    // The methodology the homepage hides is OPEN here — that is the page's reason to exist.
    const text = bodyText(container);
    expect(text).toMatch(/illustrative/i);
    expect(text).toMatch(/when we cost more/i);
    /*
     * AND THE THREE REFUSALS AS STRUCTURE, because the line above is the section's own title:
     * a page that deleted every honest branch and kept the title would leave it green. The
     * count is against the section, and the verdict a buyer is owed is the one that says we
     * cost more.
     */
    const against = container.querySelector("#against");
    expect(against?.querySelectorAll("details")).toHaveLength(3);
    expect(against?.textContent).toMatch(/costs more a month/);
  });

  it("says what a month costs beside its minutes, in the card's own figures", async () => {
    stubApi(RATE_CARD_ROUTES);
    const unpriced = bodyText(render(await RoiPage()).container);
    expect(unpriced).toContain("Not counted here: each phone number’s monthly fee, shown before you buy it.");
    cleanup();
    stubApi({
      "/v1/public/rate-card": {
        ...RATE_CARD,
        number_inr_per_month: "321.45",
        platform_fee_inr_per_month: "765.00",
      },
    });
    const priced = bodyText(render(await RoiPage()).container);
    expect(priced).toContain(
      "Not counted here: ₹321.45 a month for each phone number, and the ₹765 monthly platform fee.",
    );
    expect(priced).not.toContain("simply your minutes");
  });

  it("labels the defaults where a reader meets the label without opening anything", async () => {
    /*
     * THE CAVEAT OUTLIVED THE SECTION IT LIVED IN (9 Sep 2026). "The working" was a
     * seven-row `<dl>` restating the model that `RoiCalculator`'s own "How we calculate
     * this" disclosure already states at greater length, one screen above it — two
     * spellings of one fact on a public page — and it was deleted. The one thing it
     * carried that the disclosure does not carry IN THE OPEN is the label on the
     * benchmarks: the calculator says "illustrative" only inside two closed `<details>`.
     *
     * So the sentence moved, verbatim, into the calculator section's intro, and this is
     * the assertion that deletion needs. The `/illustrative/i` check above cannot stand in
     * for it: `textContent` reads the inside of a closed `<details>` just as happily as an
     * open one, so it passes on a page where every word of the caveat is hidden.
     */
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await RoiPage());
    const main = container.querySelector("main");
    for (const disclosure of main?.querySelectorAll("details") ?? [])
      disclosure.remove();
    expect(main?.textContent).toMatch(/not measurements we have taken/i);
    expect(main?.textContent).toMatch(/you can change every one of them/i);
  });
});

describe("the pricing page's billing step (G8-3)", () => {
  it("states the step the card serves, never a typed one", async () => {
    stubApi({ "/v1/public/rate-card": { ...RATE_CARD, billing_step_seconds: 60 } });
    const text = bodyText(render(await PricingPage()).container);
    expect(text).toContain("60-second steps");
    expect(text).toContain("a 70-second call is 120 seconds, a 10-second call is one minute");
    expect(text).not.toContain("30-second");
  });

  it("prints no step when the card cannot be read", async () => {
    stubApi({ "/v1/public/rate-card": noReply() });
    const text = bodyText(render(await PricingPage()).container);
    expect(text).not.toMatch(/\d+-second steps/);
  });
});

describe("the solutions page's own tools", () => {
  it("prices a first call to a lead from the served card", async () => {
    stubApi(RATE_CARD_ROUTES);
    const { container } = render(await SolutionsPage());
    const cost = firstCallCost(await fetchPublicRateCard());
    expect(cost).toMatch(/^₹\d/);
    const leads = container.querySelector("#follow-up");
    expect(leads?.textContent).toContain(`minute first call costs from ${cost}`);
    // The picture says the same figure as the sentence beside it.
    expect(leads?.textContent).toContain(`minute call, ${cost}`);
  });

  it("sends a reader who has a CRM to the page that says which ones connect", async () => {
    const { container } = render(await SolutionsPage());
    const tools = container.querySelector("#delivery");
    expect(tools?.querySelector('a[href="/integrations"]')?.textContent).toBe("Every tool it connects to");
    expect(tools?.textContent).not.toContain("no certified integration");
  });
});

describe("the solutions page's calling rules", () => {
  it("shows them without a row being opened", async () => {
    const { container } = render(await SolutionsPage());
    // Folding hides the reasons, never the rule: what stands outside every closed fold.
    const rules = container.querySelector("#rules")?.cloneNode(true) as HTMLElement;
    for (const words of rules.querySelectorAll("details > :not(summary)")) words.remove();
    expect(rules.textContent).toMatch(/Outgoing calls, 9am to 9pm/);
    expect(rules.textContent).toMatch(/Do-not-call checked first/);
    // Each rule shown leads to the legal page that states it, matched by its title.
    expect(container.querySelectorAll('#rules a[href^="/legal/"]')).toHaveLength(SHOWN_RULES.length);
    expect(container.querySelector("#follow-up")?.textContent).toContain("It does not call outside 9am–9pm");
  });

  it("offers every job as a row that closes the others, the first one open", async () => {
    const { container } = render(await SolutionsPage());
    const rows = [...container.querySelectorAll<HTMLDetailsElement>('details[name="job"]')];
    expect(rows.map((row) => row.open)).toEqual([true, false, false, false, false, false]);
    for (const row of rows) expect(row.textContent, row.id).toContain("Limits");
  });
});
