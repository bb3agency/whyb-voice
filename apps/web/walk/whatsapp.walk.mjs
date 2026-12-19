/**
 * The walk `scripts/walk_whatsapp.py` runs: one business connects its WhatsApp in a real browser,
 * Meta decides things about it, and the owner sees each one without touching the page.
 *
 * Nothing of ours is called here. The page is the running web app, what it shows came through our
 * API and workers, and Meta is `tests/meta_stand.py`, told what to do next through its controls.
 * `stay` proves "by itself": a mark put on the page at the start is still there, so no screen
 * below was reached by reloading.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

import { chromium } from "playwright-core";

const { world, api, meta, webPort, only, shots } = JSON.parse(process.argv[2]);
const SITE = "http://localhost:3000";
/** Meta, worker, row, live note, refetch. The page's own safety poll is slower than this. */
const LIVE_MS = 20_000;
const PORTFOLIO = "2949482758682047";
const APP = "2421617778451023";
// New every run, so a stack left up can be walked again.
const RUN = String(Date.now());
const FIRST = { waba: `1${RUN}`, number_id: `2${RUN}`, shown: "+91 98480 12345", name: "Lakshmi Traders" };
const SECOND = { waba: `3${RUN}`, number_id: `4${RUN}`, shown: "+91 98480 67890", name: "Sri Homes" };

class Fault extends Error {}
function must(held, said) {
  if (!held) throw new Fault(said);
}
const ok = (said) => console.log(`    ok  ${said}`);

async function control(path, body) {
  const answered = await fetch(`${meta}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  must(answered.ok, `${path}: ${answered.status}`);
  return answered.json();
}
const event = (account, field, value, more = {}) =>
  control("event", { entry: account.waba, field, value, at: 1, ...more });
const removed = (account, name, more = {}) =>
  event(account, "account_update", {
    event: name,
    waba_info: { waba_id: account.waba, owner_business_id: "1284923862322270", partner_app_id: APP },
  }, { entry: PORTFOLIO, ...more });
const status = (account, word, at, more = {}) =>
  event(account, "messages", {
    messaging_product: "whatsapp",
    metadata: { phone_number_id: account.number_id },
    statuses: [{ id: `wamid.walk${at}${word}`, status: word, recipient_id: "919848011111", timestamp: String(Math.floor(Date.now() / 1000) + at), ...more }],
  }, { at });
const UNPAID = { errors: [{ code: 131042, title: "Business eligibility payment issue" }] };
const BILLED = { pricing: { billable: true, type: "regular", category: "utility" } };
const verdict = (account, name, language, word, more = {}) =>
  event(account, "message_template_status_update", {
    event: word,
    message_template_name: name,
    message_template_language: language,
    reason: more.reason ?? "NONE",
  }, more);

/** A small PNG that is wider than it is tall, as a shop's photo would be. */
function photo() {
  const [width, height] = [900, 600];
  const row = Buffer.alloc(1 + width * 3);
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const line = Buffer.from(row);
    for (let x = 0; x < width; x += 1) {
      const inside = (x - 450) ** 2 + (y - 300) ** 2 < 200 ** 2;
      line.set(inside ? [247, 181, 56] : [24, 92, 74], 1 + x * 3);
    }
    rows.push(line);
  }
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (kind, data) => {
    const body = Buffer.concat([Buffer.from(kind), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([magic, chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
const PHOTO = photo();

/** Meta's SDK and its sign-in window, as far as our page can tell them apart from the real ones. */
const SDK = `window.FB = {
  init: function (o) { window.__fbInit = o; },
  login: function (done, options) {
    window.__fbLogin = options;
    window.open("https://www.facebook.com/v25.0/dialog/oauth", "meta", "width=500,height=600");
    window.addEventListener("message", function heard(e) {
      if (e.origin !== "https://www.facebook.com") return;
      window.removeEventListener("message", heard);
      done(e.data.indexOf("CANCEL") > 0 ? { authResponse: null } : { authResponse: { code: "code-" + JSON.parse(e.data).data.waba_id } });
    });
  },
};
if (window.fbAsyncInit) window.fbAsyncInit();`;

class Owner {
  constructor(browser, who) {
    this.browser = browser;
    this.who = who;
    this.next = null;
    this.troubles = [];
  }

  async open() {
    this.context = await this.browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: "light" });
    await this.context.addCookies([{ ...this.who.cookie, domain: "localhost", path: "/", httpOnly: true, sameSite: "Strict" }]);
    await this.context.route("https://connect.facebook.net/**", (route) =>
      route.fulfill({ contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body: SDK }));
    await this.context.route("https://www.facebook.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: `<script>opener.postMessage(${JSON.stringify(JSON.stringify(this.next))}, "*"); setTimeout(close, 50)</script>` }));
    await this.context.route("https://pps.whatsapp.net/**", (route) => route.fulfill({ contentType: "image/png", body: PHOTO }));
    this.page = await this.context.newPage();
    this.page.on("pageerror", (error) => this.troubles.push(String(error)));
    this.page.on("console", (message) => {
      if (message.type() === "error" && /Content Security Policy|hydrat|Maximum update/i.test(message.text())) this.troubles.push(message.text());
    });
    await this.page.goto(`${SITE}/c/${this.who.slug}/integrations#whatsapp`, { timeout: 180_000 });
    await this.sees("WhatsApp from your own number", 120_000);
    await this.page.evaluate(() => { window.__stay = true; });
  }

  async stayed() {
    must(await this.page.evaluate(() => window.__stay === true), "the page was reloaded");
  }

  async sees(text, limit = LIVE_MS) {
    const found = typeof text === "string" ? this.page.getByText(text, { exact: false }) : this.page.getByText(text);
    try {
      await found.filter({ visible: true }).first().waitFor({ timeout: limit });
    } catch {
      const shown = (await this.page.locator("main").innerText().catch(() => "")).slice(0, 3000);
      throw new Fault(`never shown: ${text}\n--- on the page\n${shown}`);
    }
  }

  async gone(text, limit = LIVE_MS) {
    await this.page.waitForFunction((t) => !document.body.innerText.includes(t), text, { timeout: limit }).catch(() => {
      throw new Fault(`still shown: ${text}`);
    });
  }

  button(name) {
    return this.page.getByRole("button", { name }).filter({ visible: true }).first();
  }

  async press(name) {
    const button = this.button(name);
    await button.waitFor({ timeout: 15_000 });
    await button.click({ timeout: 15_000 });
  }

  /** The pressed button has its answer: the words of the press before it are gone. */
  async settled() {
    const busy = this.page.locator("#whatsapp [data-status=pending]");
    await busy.first().waitFor({ timeout: 3_000 }).catch(() => undefined);
    await busy.first().waitFor({ state: "detached", timeout: 40_000 });
  }

  /** What the owner will have done in Meta's window when it closes. */
  will(account, name = "FINISH") {
    this.next = {
      type: "WA_EMBEDDED_SIGNUP",
      event: name,
      data: { waba_id: account.waba, phone_number_id: account.number_id, business_id: "333" },
    };
  }

  async details(words) {
    await this.press(/I'm new to WhatsApp Business/);
    await this.page.getByLabel("Business name").waitFor();
    for (const [label, value] of Object.entries(words)) {
      const box = this.page.getByLabel(label, { exact: true });
      if (label === "Category") await box.selectOption({ label: value });
      else await box.fill(value);
    }
  }

  async shot(name) {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    const section = this.page.locator("#whatsapp");
    // The app's own bars and Next's development mark are not part of the screen pictured.
    const style = "header, nav, nextjs-portal, [data-slot='live-calls'] { visibility: hidden !important }";
    for (const [size, width, height] of [["desktop", 1440, 1000], ["phone", 390, 844]]) {
      await this.page.setViewportSize({ width, height });
      const tall = await section.evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
      await this.page.setViewportSize({ width, height: Math.max(height, tall + 500) });
      for (const theme of ["light", "dark"]) {
        await this.page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), theme === "dark");
        await this.page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        await this.page.waitForTimeout(350);
        await section.screenshot({ path: join(shots, `${name}-${size}-${theme}.png`), animations: "disabled", style });
        const wide = await this.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        must(wide <= 0, `${name} at ${width}px scrolls sideways by ${wide}px`);
      }
    }
    await this.page.evaluate(() => document.documentElement.classList.remove("dark"));
    await this.page.emulateMedia({ colorScheme: "light" });
    await this.page.setViewportSize({ width: 1440, height: 1000 });
  }
}

const held = async (account) => (await control("state")).accounts[account.waba];

const PARTS = {
  async connect({ one }) {
    await one.details({
      Category: "Shopping and Retail",
      "What you do": "Rice, pulses and oils for homes and shops in Vijayawada.",
      Website: "www.lakshmitraders.example",
      Address: "12 Main Road, Vijayawada",
    });
    await one.page.getByLabel("Add a picture").setInputFiles({ name: "shop.png", mimeType: "image/png", buffer: PHOTO });
    await one.page.getByRole("group", { name: "How customers see you" }).locator("img").waitFor();
    await one.shot("1-before-connecting");
    await one.press("Continue");
    one.will(FIRST, "CANCEL");
    await one.press("Connect WhatsApp");
    await one.sees("Nothing was connected.");
    ok("closing Meta's window connects nothing and says so");
    one.will(FIRST);
    await one.press("Connect WhatsApp");
    await one.sees("Save your WhatsApp PIN now");
    const asked = await one.page.evaluate(() => window.__fbLogin);
    must(asked.extras.setup.business.name === "Lakshmi Traders", "Meta's window was not filled in");
    must(asked.extras.setup.phone.category === "RETAIL", "Meta's window was not given the category");
    const account = await held(FIRST);
    await one.sees(account.pin);
    ok("connected; the PIN shown is the one Meta holds");
    await one.sees(/Setting up, \d of 5 done/);
    await one.sees(/0 of \d+ approved/, 60_000);
    must(account.subscribed, "our app is not subscribed to the account");
    must((await held(FIRST)).profile.websites[0] === "https://www.lakshmitraders.example", "the website was not saved");
    ok("the ready-made messages arrived at Meta and the count appeared by itself");
    const deadline = Date.now() + LIVE_MS;
    while (!(await held(FIRST)).profile.profile_picture_url && Date.now() < deadline) await new Promise((r) => setTimeout(r, 300));
    must((await held(FIRST)).profile.profile_picture_url, "the picture was not saved");
    await one.gone("Saving picture");
    ok("the details and the picture are on the profile at Meta");
    await one.shot("2-setting-up");
    await one.press("I saved it");
    await one.gone("Save your WhatsApp PIN now");
  },

  async name({ one }) {
    const say = (decision, reason, at, more = {}) =>
      event(FIRST, "phone_number_name_update", {
        display_phone_number: "919848012345", decision, requested_verified_name: FIRST.name, rejection_reason: reason,
      }, { at, ...more });
    await control("set", { waba: FIRST.waba, number: { name_status: "DECLINED" } });
    await say("REJECTED", "NAME_FORMAT_UNACCEPTABLE", 10);
    await one.sees("Name declined");
    await one.sees("Meta does not allow the way it is written.");
    ok("a declined name, with Meta's reason in words");
    await one.shot("5-name-declined");
    await control("set", { waba: FIRST.waba, number: { name_status: "APPROVED" } });
    await say("APPROVED", null, 20, { times: 2 });
    await one.sees("Approved by Meta.");
    await say("REJECTED", "NAME_FORMAT_UNACCEPTABLE", 10);
    await new Promise((r) => setTimeout(r, 2500));
    await one.sees("Approved by Meta.");
    ok("approved, told twice; the old refusal arriving late changes nothing");
  },

  async messages({ one }) {
    const templates = Object.values((await held(FIRST)).templates);
    must(templates.length >= 4, "the ready-made messages were not submitted");
    const [first, ...others] = templates;
    await verdict(FIRST, first.name, first.language, "REJECTED", { at: 30, reason: "INVALID_FORMAT" });
    await one.sees("1 need you.");
    ok("a refused message, on its own row");
    await verdict(FIRST, first.name, first.language, "APPROVED", { at: 40 });
    for (const t of others) await verdict(FIRST, t.name, t.language, "APPROVED", { at: 40, times: 2 });
    await verdict(FIRST, first.name, first.language, "REJECTED", { at: 30, reason: "INVALID_FORMAT" });
    await one.sees(`${templates.length} of ${templates.length} approved.`, 40_000);
    await one.sees(/^Connected$/);
    ok("all approved, some told twice and one out of order; the header says Connected");
  },

  async quality({ one }) {
    await control("set", { waba: FIRST.waba, number: { quality_rating: "YELLOW", whatsapp_business_manager_messaging_limit: "TIER_2K" } });
    await event(FIRST, "phone_number_quality_update", { display_phone_number: "919848012345", event: "FLAGGED", current_limit: "TIER_2K" });
    await one.sees("Quality medium");
    await one.sees("Up to 2,000 new chats a day");
    ok("a drop in quality and a new limit");
    await control("set", { waba: FIRST.waba, block: { WABA: 131031 } });
    await one.press("Check now");
    await one.sees("Meta says this number can't send yet");
    await one.sees("Meta has restricted your account.");
    await control("set", { waba: FIRST.waba, block: {} });
    await one.press("Check now");
    await one.gone("Meta says this number can't send yet");
    ok("Meta's health check says the number cannot send, and then that it can");
  },

  async payment({ one }) {
    await one.sees("Not confirmed");
    await status(FIRST, "delivered", 50, BILLED);
    await one.sees("Meta last billed a message on");
    ok("working, once Meta has billed a message");
    await one.shot("3-connected");
    await status(FIRST, "failed", 60, UNPAID);
    await one.sees("Payment problem");
    must((await one.page.getByRole("link", { name: "Fix payment in Meta" }).count()) === 1, "not one way to fix it");
    await status(FIRST, "read", 55, BILLED);
    await new Promise((r) => setTimeout(r, 2500));
    await one.sees("Payment problem");
    ok("a problem when Meta refuses one; an older message read late does not hide it");
    await one.shot("4-problem-payment");
    await status(FIRST, "delivered", 70, BILLED);
    await one.gone("Payment problem");
    ok("working again after the next billed message");
  },

  async profile({ one }) {
    await one.press("Edit details");
    const drawer = one.page.getByRole("dialog", { name: "Edit details" });
    await drawer.getByLabel("What you do").fill("Rice only");
    await control("fail", { profile_save: [[400, 100, "Description is not allowed."]] });
    await drawer.getByRole("button", { name: "Save" }).click();
    await one.sees("Description is not allowed.");
    await drawer.getByRole("button", { name: "Save" }).click();
    await drawer.waitFor({ state: "detached" });
    must((await held(FIRST)).profile.description === "Rice only", "Meta does not hold the change");
    await one.sees("Rice only");
    ok("a save Meta refuses keeps the words and shows its reason; the next one is kept");
    await one.page.getByLabel("Change picture").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("no") });
    await one.sees("We could not open that picture.");
    ok("a file that is no picture is refused before it is sent");
  },

  async token({ one }) {
    await control("set", { waba: FIRST.waba, drop_keys: true });
    await event(FIRST, "phone_number_quality_update", { display_phone_number: "919848012345", event: "UPGRADE" });
    await one.sees("Reconnect WhatsApp to keep sending");
    await one.press("Reconnect WhatsApp");
    one.will(FIRST);
    await one.press("Reconnect WhatsApp");
    await one.gone("Reconnect WhatsApp to keep sending");
    await one.sees(/^Connected$/);
    const account = await held(FIRST);
    must(account.subscribed, "a Reconnect left our app unsubscribed");
    ok("a dead key asks for a Reconnect, and one sign-in brings everything back");
  },

  async removal({ one }) {
    await control("set", { waba: FIRST.waba, drop_keys: true });
    await removed(FIRST, "PARTNER_APP_UNINSTALLED");
    await removed(FIRST, "PARTNER_REMOVED", { times: 2 });
    await one.sees("You removed WHYB Voice in Meta");
    await one.sees("Removed in Meta");
    ok("removing us in Meta shows at once");
    await one.shot("6-removed-in-meta");
    await new Promise((r) => setTimeout(r, 2500));
    await one.press("Reconnect WhatsApp");
    one.will(FIRST);
    await one.press("Reconnect WhatsApp");
    await one.gone("You removed WHYB Voice in Meta");
    await removed(FIRST, "PARTNER_REMOVED", { at: -600 });
    await new Promise((r) => setTimeout(r, 2500));
    await one.sees(/^Connected$/);
    ok("back after signing in; the old removal arriving late does not end it");
  },

  async again({ one }) {
    const before = (await held(FIRST)).pin;
    await one.press("Disconnect");
    await one.sees("Your number, account and messages stay yours in Meta.");
    await one.page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click();
    await one.sees("I'm new to WhatsApp Business");
    must(!(await held(FIRST)).subscribed, "Meta was not asked to stop sending us its events");
    ok("disconnected, and Meta stops reporting to us");
    // A number off the platform for a while has to be registered again, against its old PIN.
    await control("set", { waba: FIRST.waba, number: { status: "PENDING" } });
    await one.details({});
    await one.press("Continue");
    one.will(FIRST);
    await one.press("Connect WhatsApp");
    await one.sees("Save your WhatsApp PIN now");
    const now = (await held(FIRST)).pin;
    must(now !== before, "the PIN was not replaced");
    await one.sees(now);
    const total = Object.keys((await held(FIRST)).templates).length;
    await one.sees(new RegExp(`of ${total} approved`), 60_000);
    await one.gone("Not sent to Meta");
    ok("connected again: a new PIN over the old one, and last time's messages taken up");
  },

  async neighbours({ one, two }) {
    await two.details({});
    await two.press("Continue");
    two.will(FIRST);
    await two.press("Connect WhatsApp");
    await two.sees("This WhatsApp account is already connected to WHYB Voice.");
    ok("another client cannot take a connected account");
    await event(FIRST, "account_update", { event: "ACCOUNT_VIOLATION" });
    await one.sees("Meta says your account broke their rules.");
    must(!(await two.page.locator("main").innerText()).includes("broke their rules"), "a neighbour heard of it");
    await event(FIRST, "account_update", { event: "DISABLED_UPDATE", ban_info: { waba_ban_state: "REINSTATE" } }, { at: 5 });
    await one.gone("Meta says your account broke their rules.");
    ok("one client's event reaches that client only");
  },

  async faults({ two }) {
    const attempt = async () => {
      two.will(SECOND);
      await two.press("Connect WhatsApp");
    };
    await control("fail", { exchange: ["silent"] });
    await attempt();
    await two.sees("Meta did not accept this step", 30_000);
    ok("Meta silent at the first step: nothing is connected, and it can be tried again");
    await control("fail", { subscribe: [[500, 2]] });
    await attempt();
    await two.sees("One step did not finish");
    ok("our link refused: the account is kept, with the step named");
    for (const [step, fault] of [["phone", "silent"], ["register", [400, 133016]], ["phone", [500, 2]]]) {
      await control("fail", { [step]: [fault] });
      await two.press("Finish set-up");
      await two.settled();
      await two.sees("Meta still refused one step.");
    }
    ok("silence and refusals at the number's steps, each resumable");
    await control("fail", { template: [[500, 2]], token_read: [[500, 2]] });
    await two.press("Finish set-up");
    await two.gone("One step did not finish", 30_000);
    const account = await held(SECOND);
    must(account.subscribed && account.number.status === "CONNECTED", "the number is not ready at Meta");
    await two.sees(account.pin);
    ok("finished: every step done once, and the PIN shown by the step that set it");
    await two.press(/Send them again/);
    await two.gone("Some standard messages did not reach Meta.", 60_000);
    ok("a message Meta did not take is sent again");
    await control("fail", { profile_read: [[500, 2]] });
    await two.press("Check now");
    await two.sees("Meta did not show us your profile just now.");
    await two.press("Try again");
    await two.button("Edit details").waitFor();
    ok("a profile that could not be read says so, and Try again reads it");
    const forged = await event(SECOND, "account_update", { event: "ACCOUNT_VIOLATION" }, { forged: true });
    must(forged.answers[0] === 401, `a forged webhook was answered ${forged.answers[0]}`);
    ok("a webhook not signed by Meta is refused");
  },

  async longest({ two }) {
    const name = "శ్రీ వెంకటేశ్వర రియల్ ఎస్టేట్ అండ్ కన్‌స్ట్రక్షన్స్ ప్రైవేట్ లిమిటెడ్";
    await control("set", { waba: SECOND.waba, number: { verified_name: name } });
    await two.press("Check now");
    await two.sees(name);
    await two.press("Edit details");
    const drawer = two.page.getByRole("dialog", { name: "Edit details" });
    await drawer.getByLabel("What you do").fill("మా ఇళ్ళు, స్థలాలు మరియు అపార్ట్‌మెంట్లు. ".repeat(20).slice(0, 512));
    await drawer.getByLabel("Email", { exact: true }).fill(`${"sales.and.support.".repeat(5)}@sri-venkateswara-constructions.example`);
    await drawer.getByLabel("Website", { exact: true }).fill(`https://www.sri-venkateswara-constructions.example/${"projects-in-vijayawada-".repeat(8)}`);
    await drawer.getByLabel("Address").fill("Flat 402, Sri Sai Residency, ".repeat(9).slice(0, 256));
    await drawer.getByRole("button", { name: "Save" }).click();
    await drawer.waitFor({ state: "detached" });
    await two.shot("7-longest-words");
    ok("the longest words Meta allows fit, on a desktop and a phone");
  },

  /** Removed in Meta, and then given up here too: the key is dead, and Disconnect still works. */
  async leave({ two }) {
    await control("set", { waba: SECOND.waba, drop_keys: true });
    await removed(SECOND, "PARTNER_APP_UNINSTALLED");
    await two.sees("You removed WHYB Voice in Meta");
    await two.sees("Not known now");
    await two.gone("Quality high");
    await two.press("Disconnect");
    await two.sees("Nothing is being sent from this number now.");
    await two.page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click();
    await two.sees("I'm new to WhatsApp Business");
    ok("what we can no longer see is not shown as current, and Disconnect takes the number off");
  },
};

const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP localhost:3000 127.0.0.1:${webPort}`] });
const one = new Owner(browser, world[0]);
const two = new Owner(browser, world[1]);
let failed = 0;
try {
  for (const account of [FIRST, SECOND]) await control("account", account);
  await one.open();
  await two.open();
  for (const [name, part] of Object.entries(PARTS)) {
    if (only.length && !only.includes(name)) continue;
    console.log(name);
    try {
      await part({ one, two });
      await one.stayed();
      await two.stayed();
    } catch (error) {
      failed += 1;
      console.log(`  FAULT  ${error instanceof Error ? error.message : error}`);
      if (shots) await (["faults", "longest", "leave"].includes(name) ? two : one).page.screenshot({ path: join(shots, `fault-${name}.png`), fullPage: true }).catch(() => undefined);
      // Every part stands on the one before it.
      break;
    }
  }
  const { strangers } = await control("state");
  must(strangers.length === 0, `asked of Meta and not in its pages: ${strangers.join(", ")}`);
  for (const owner of [one, two]) must(owner.troubles.length === 0, `the page complained: ${owner.troubles.join("\n")}`);
} catch (error) {
  failed += 1;
  console.log(`FAULT  ${error instanceof Error ? error.message : error}`);
}
await browser.close();
console.log(failed ? "\nthe walk FAILED" : `\nthe walk is whole (${api})`);
process.exit(failed ? 1 : 0);
