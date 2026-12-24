import { lookup } from "@/lib/lookup";
import { TRADE_PAGES } from "@/lib/site";

/**
 * One moment of a call for each trade, for the homepage's picker. The two lines are the trade
 * page's own example call, word for word, and each detail carries the label a new agent of that
 * trade starts with (`whyb_shared/verticals.json` or the core lead fields), so what a visitor
 * sees here is what they meet on the page and in the console. `tests/tradeCalls.test.ts` holds
 * all three together.
 */
export interface TradeCall {
  readonly asks: string;
  readonly says: string;
  /** Lead detail and its value, in the order the lead shows them. */
  readonly noted: readonly (readonly [string, string])[];
  /** How the call ended, in two or three words. */
  readonly end: string;
}

export const TRADE_CALLS: Readonly<Record<string, TradeCall>> = {
  clinics: {
    asks: "My daughter has had a fever since yesterday. Should I give her another dose?",
    says: "I can’t advise on medicine. The doctor has to do that. If you feel she can’t wait until morning, please take her to the nearest hospital now. Or shall I book the first free time tomorrow, 9:20?",
    noted: [
      ["Name", "Sahasra"],
      ["Symptom / reason", "Fever since yesterday"],
      ["Preferred slot", "Tomorrow, 9:20 am"],
    ],
    end: "Visit booked",
  },
  "real-estate": {
    asks: "A little high. I was thinking 55. Is your project RERA registered?",
    says: "Yes. Shall I send the registration number on WhatsApp to this number, so you can check it?",
    noted: [
      ["Name", "Praveen"],
      ["Budget (lakhs)", "55"],
      ["Location", "Kompally"],
      ["Site visit", "Sunday, 11 am"],
    ],
    end: "Visit agreed",
  },
  insurance: {
    asks: "Yes, only the car. Will they pay the full amount?",
    says: "I can’t say what will be paid. Our claims person, Ravi, can guide you. Shall I connect you to him now?",
    noted: [
      ["Policy type", "Car"],
      ["What they want", "To make a claim"],
      ["Notes", "Hit near Benz Circle, everyone safe"],
    ],
    end: "Passed to Ravi",
  },
  "coaching-institutes": {
    asks: "My son. He finished tenth. What is the fee for your two year JEE batch?",
    says: "It is 95,000 rupees a year, and you can pay in three parts. Is he looking at the morning batch or the evening one?",
    noted: [
      ["Course", "JEE, two years, evening"],
      ["Class / year", "Finished tenth"],
      ["Demo booked", "Thursday, 6 pm"],
    ],
    end: "Demo class booked",
  },
  "car-dealers": {
    asks: "I gave my Swift in the morning. Is it done?",
    says: "Let me check. The sheet says washing is finished and the final check is going on.",
    noted: [
      ["Vehicle", "Swift"],
      ["What they want", "To know when it is ready"],
      ["Notes", "Call when the final check is done"],
    ],
    end: "Advisor to call",
  },
  restaurants: {
    asks: "Takeaway. Two chicken biryani and one veg, all full, and one paneer sixty five. No, make it two.",
    says: "So that’s two full chicken biryani, one full veg biryani, and two paneer sixty five. Right?",
    noted: [
      ["Name", "Harish"],
      ["Booking or order", "Takeaway, three biryanis, two paneer 65"],
      ["Preferred time", "In ten minutes"],
    ],
    end: "Order taken",
  },
  hotels: {
    asks: "Hello, Godavari Residency? Do you have rooms on the 14th?",
    says: "I can take your request for the 14th and the front desk will confirm it. How many nights, and how many of you?",
    noted: [
      ["Booking for", "Family room"],
      ["Date", "14th, one night"],
      ["Guests", "Three adults, two children"],
    ],
    end: "Desk to confirm",
  },
  "home-services": {
    asks: "AC is on but no cooling. How much for gas filling?",
    says: "It may not be the gas, so the technician checks first. The visit is 400 rupees, and he tells you the cost before he starts. Is that all right?",
    noted: [
      ["Service wanted", "AC not cooling"],
      ["Area", "Miyapur"],
      ["Slot agreed", "Tomorrow, 6 pm"],
    ],
    end: "Visit booked",
  },
};

/** The trades the picker offers, in the site's own order: only one that has a call to show. */
export const PICKER_TRADES: readonly { slug: string; label: string; call: TradeCall }[] = TRADE_PAGES.flatMap(({ slug, label }) => {
  const call = lookup(TRADE_CALLS, slug);
  return call === undefined ? [] : [{ slug, label, call }];
});
