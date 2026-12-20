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

const MISSED = "whyb_missed_call", SAVE = "whyb_save_our_number";
/** Something that happens to this client and not on its screen (`tests/whatsapp_walk_world`). */
const happen = (what, about = {}) => control("happen", { what, ...about });
const missed = (who, phone) => happen("missed", { tenant: who.tenant, phone });
const booked = (who, phone) => happen("booked", { tenant: who.tenant, phone });
/** The messages one client's number took for a person. */
const taken = async (account, phone) =>
  (await held(account)).sent.filter((m) => !phone || m.to === phone.slice(1));
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(found, said, limit = LIVE_MS) {
  for (const end = Date.now() + limit; ; await pause(300)) {
    const value = await found();
    if (value) return value;
    must(Date.now() < end, said);
  }
}
/** Long enough for a job to have run had there been one to run. */
const settledAfter = 4_000;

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

  /** The panel with the two switches, and a history drawer read afresh. */
  get panel() {
    return this.page.locator("#caller-messages");
  }

  async says(text, limit = LIVE_MS) {
    await this.panel.getByText(text).first().waitFor({ timeout: limit }).catch(async () => {
      throw new Fault(`the messages panel never said: ${text}\n--- it says\n${await this.panel.innerText()}`);
    });
  }

  /** Flip one switch, with the emailed code already typed for it. */
  async flip(name, verb, on = true) {
    await happen("code", { user: this.who.user, action: `${verb}:${this.who.slug}` });
    const toggle = this.panel.getByRole("switch", { name });
    await until(async () => !(await toggle.isDisabled()), `${name} cannot be pressed`);
    await toggle.setChecked(on, { force: true, timeout: 15_000 }).catch(() => undefined);
    await until(async () => (await toggle.isChecked()) === on, `${name} did not turn ${on ? "on" : "off"}`);
  }

  async history(...rows) {
    await this.press("See history");
    const drawer = this.page.getByRole("dialog", { name: "Messages we sent" });
    for (const row of rows) {
      await drawer.getByRole("listitem").filter({ hasText: row[0] }).filter({ hasText: row[1] }).first()
        .waitFor({ timeout: LIVE_MS }).catch(async () => {
          throw new Fault(`the history has no row with ${row.join(" and ")}\n${await drawer.innerText()}`);
        });
    }
    return drawer;
  }

  async closeDrawer() {
    await this.page.keyboard.press("Escape");
    await this.page.getByRole("dialog").waitFor({ state: "detached" });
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

  /** The list of accounts agents use, with WhatsApp in it. */
  get accounts() {
    return this.page.locator("ul", { has: this.page.locator('li img[src$="/whatsapp.svg"]') }).first();
  }

  async shot(name, section = this.page.locator("#whatsapp")) {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    // The app's own bars and Next's development mark are not part of the screen pictured.
    const style = "header:not([role=dialog] header), nav, nextjs-portal, [data-slot='live-calls'] { visibility: hidden !important }";
    for (const [size, width, height] of [["desktop", 1440, 1000], ["phone", 390, 844]]) {
      await this.page.setViewportSize({ width, height });
      // A drawer is as tall as the window; a section is pictured whole.
      const drawer = (await section.getAttribute("role")) === "dialog";
      const tall = drawer ? -500 : await section.evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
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
  /** Before any WhatsApp: nothing can be switched on, and a missed call sends nothing. */
  async unconnected({ one, two }) {
    await one.says("Connect your WhatsApp to switch these on.");
    must(await one.panel.getByRole("switch", { name: /Missed your call/ }).isDisabled(), "it could be switched on");
    must((await one.panel.getByRole("link", { name: "Connect WhatsApp" }).count()) === 1, "not one way to fix it");
    await one.shot("8-callers-not-connected", one.panel);
    ok("no WhatsApp: the switches are off and held, with one button");

    await happen("key", { tenant: world[1].tenant, kind: "aisensy" });
    await happen("key", { tenant: world[1].tenant, kind: "interakt" });
    await two.says("Add this message at your WhatsApp provider first.");
    await two.shot("8-callers-provider-setup", two.panel);
    for (const [message, kind, label, name] of [
      [/Missed your call/, "Interakt", "Template code name", "missed_x1"],
      [/Save our number/, "AiSensy", "Campaign name", "Save us"],
    ]) {
      await two.panel.getByRole("listitem").filter({ has: two.page.getByRole("switch", { name: message }) })
        .getByRole("button", { name: "Show me how" }).click();
      const drawer = two.page.getByRole("dialog");
      await drawer.getByLabel("Send it through").selectOption({ label: `${kind}, Sri Homes` });
      await drawer.getByLabel(label).fill(name);
      await two.shot(`8-callers-${kind.toLowerCase()}`, drawer);
      await drawer.getByRole("button", { name: "It's approved, use it" }).click();
      await drawer.waitFor({ state: "detached" });
      await two.says(`Through ${kind}, in English.`);
    }
    await two.flip(/Missed your call/, "missed_call_message");
    await two.flip(/Save our number/, "save_number_message");
    await missed(world[1], "+919848020001");
    await booked(world[1], "+919848020002");
    const asked = await until(async () => {
      const made = await throughKeys();
      return made.length >= 2 && made;
    }, "AiSensy and Interakt were not asked");
    const ofInterakt = asked.find((a) => a.host === "api.interakt.ai").body;
    const ofAiSensy = asked.find((a) => a.host === "backend.aisensy.com").body;
    must(asked.length === 2 && ofInterakt.phoneNumber === "9848020001" && ofInterakt.template.name === "missed_x1", "Interakt was asked for something else");
    must(ofAiSensy.destination === "+919848020002" && ofAiSensy.campaignName === "Save us" && ofAiSensy.templateParams[0] === "Sri Homes", "AiSensy was asked for something else");
    await two.says(/Through Interakt, in English\. Last sent/);
    ok("through a pasted key: the owner names the message, and each company is asked once for it");
    await two.flip(/Missed your call/, "missed_call_message", false);
    await two.flip(/Save our number/, "save_number_message", false);
  },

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
    await one.shot("9-accounts-before", one.accounts);
    await one.press("Continue");
    const guide = one.page.getByRole("region", { name: "What Meta asks you" });
    for (let page = 1; ; page += 1) {
      await one.shot(`1-guide-${page}`, page === 1 ? undefined : guide);
      // A drawing is cut off at its own edge, so one that has grown too tall loses its button.
      const [held, needs] = await guide.locator("figure > [aria-hidden]").evaluate((el) => [el.clientHeight, el.scrollHeight]);
      must(needs <= held, `page ${page} of the guide is ${needs - held}px taller than its frame`);
      const next = guide.getByRole("button", { name: "Next step" });
      if (await next.isDisabled()) {
        must(page === 8, `the guide ended at page ${page}`);
        break;
      }
      await next.click();
    }
    must((await one.page.getByLabel("Business name").count()) === 0, "the details came back");
    ok("the guide shows each of Meta's screens");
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

  /** Switched on while Meta is still checking: it waits, and sends nothing meanwhile. */
  async waiting({ one }) {
    await one.says(/Meta is checking this message/);
    await one.flip(/Missed your call/, "missed_call_message");
    await one.says(/It starts by itself/);
    await one.shot("8-callers-waiting", one.panel);
    await missed(world[0], "+919848010001");
    await one.history(["Missed your call", "Meta had not approved the message yet."]);
    await one.closeDrawer();
    must((await taken(FIRST)).length === 0, "a message went before Meta approved it");
    ok("waiting for Meta: nothing is sent, and the history says why");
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
    must(templates.length >= 6, "the ready-made messages were not submitted");
    const [first, ...others] = templates;
    await verdict(FIRST, first.name, first.language, "REJECTED", { at: 30, reason: "INVALID_FORMAT" });
    await one.sees("1 need you.");
    ok("a refused message, on its own row");
    const approved = Object.fromEntries(Object.keys((await held(FIRST)).templates).map((key) => [key, "APPROVED"]));
    await control("set", { waba: FIRST.waba, templates: approved });
    await verdict(FIRST, first.name, first.language, "APPROVED", { at: 40 });
    for (const t of others) await verdict(FIRST, t.name, t.language, "APPROVED", { at: 40, times: 2 });
    await verdict(FIRST, first.name, first.language, "REJECTED", { at: 30, reason: "INVALID_FORMAT" });
    await one.sees(`${templates.length} of ${templates.length} approved.`, 40_000);
    await one.sees(/^Connected$/);
    ok("all approved, some told twice and one out of order; the header says Connected");
  },

  /** The owner's own words for a ready-made message, checked by Meta again and then sent. */
  async words({ one }) {
    const key = "whyb_missed_call:en";
    const before = (await held(FIRST)).templates[key].components;
    await one.press("Edit Missed your call");
    const editor = one.page.getByRole("dialog", { name: "Missed your call" });
    const english = await editor.getByLabel("Language").locator("option", { hasText: "English" }).getAttribute("value");
    await editor.getByLabel("Language").selectOption(english);
    const words = editor.getByLabel("The message");
    const send = editor.getByRole("button", { name: "Send to Meta" });
    await one.shot("9-editor", editor);

    await words.fill("sory we misd you pls call us bak.");
    await editor.getByText("Taken out: Your business name. You can put it back any time.").waitFor();
    must(!(await send.isDisabled()), "a message without a detail could not be sent");
    await one.shot("9-editor-detail-out", editor);
    // No model answers in here: the request, the job and the answer are what is walked.
    await editor.getByLabel("Ask AI").fill("Keep it short and polite");
    await editor.getByRole("button", { name: "Tidy it up" }).click();
    await editor.getByText("AI did not answer. Try again in a minute.").waitFor({ timeout: 60_000 });
    ok("a detail may be taken out; AI that cannot answer says so and changes nothing");

    // A written answer stands in for the model's, to see how one is offered and taken.
    const answers = /\/wording\/[0-9a-f-]+$/;
    const written = "Hello from [Your business name].\n\nSorry we missed your call. Please call us back when it suits you.";
    await one.page.route(answers, async (route) => {
      const response = await route.fetch();
      const json = { ...(await response.json()), state: "ready", failure: null, title: "We missed you", message: written, check: [] };
      await route.fulfill({ response, json });
    });
    await editor.getByRole("button", { name: "Tidy it up" }).click();
    await editor.getByText("AI suggests").waitFor();
    must((await words.inputValue()) === "sory we misd you pls call us bak.", "AI changed the words before the owner took them");
    await one.shot("9-editor-ai", editor);
    await editor.getByRole("button", { name: "Use this" }).click();
    must((await words.inputValue()) === written, await words.inputValue());
    await one.page.unroute(answers);
    ok("an AI answer is shown beside the owner's words and used only when they take it");

    await words.fill("Hello from ! We rang and missed you.\nPlease call *us back* when it suits you.");
    await words.evaluate((el) => el.setSelectionRange(11, 11));
    await editor.getByRole("button", { name: "Your business name" }).click();
    must((await words.inputValue()).startsWith("Hello from [Your business name]!"), await words.inputValue());
    await editor.getByLabel("Title (optional)").fill("We missed you");
    await editor.locator("select").last().selectOption("call");
    await one.shot("9-editor-changed", editor);
    await send.click();
    await editor.waitFor({ state: "detached" });
    const now = (await held(FIRST)).templates[key];
    must(now.status === "PENDING", "Meta was not asked to check the new words");
    must(JSON.stringify(now.components) !== JSON.stringify(before), "Meta still has the old words");
    const body = now.components.find((c) => c.type === "BODY");
    must(body.text === "Hello from {{1}}! We rang and missed you.\nPlease call *us back* when it suits you.", body.text);
    must(now.components.some((c) => c.type === "HEADER" && c.text === "We missed you"), "the title was lost");
    must(now.components.some((c) => c.type === "BUTTONS"), "the button was lost");
    ok("the new words, title and button are at Meta, the detail on its own number");

    await one.sees("1 of 2 approved");
    await control("set", { waba: FIRST.waba, templates: { [key]: "APPROVED" } });
    await verdict(FIRST, "whyb_missed_call", "en", "APPROVED", { at: 60 });
    await one.gone("1 of 2 approved", 40_000);
    await one.press("Edit Missed your call");
    await editor.getByLabel("Language").selectOption(english);
    await editor.getByText(/Meta allows one change a day/).waitFor();
    await one.shot("9-editor-tomorrow", editor);
    await one.page.keyboard.press("Escape");
    await editor.waitFor({ state: "detached" });
    ok("approved again; Meta's one change a day is said, not refused later");

    await one.press("Add a message");
    const fresh = one.page.getByRole("dialog", { name: "New message" });
    await fresh.getByLabel("What is this message for?").fill("Order ready");
    await fresh.getByLabel("The message").fill("Your order is ready. Please collect it today. Thank you.");
    await one.shot("9-editor-new", fresh);
    await fresh.getByRole("button", { name: "Send to Meta" }).click();
    await fresh.waitFor({ state: "detached" });
    must((await held(FIRST)).templates["order_ready:en"], "the owner's own message did not reach Meta");
    await control("set", { waba: FIRST.waba, templates: { "order_ready:en": "APPROVED" } });
    await verdict(FIRST, "order_ready", "en", "APPROVED", { at: 60 });
    ok("a message of the owner's own is at Meta");
  },

  /** The two messages, from the client's own number, once each. */
  async callers({ one }) {
    await one.sees("Not confirmed");
    const [ravi, sita, gopi, uma, late] = [11, 12, 13, 14, 15].map((n) => `+9198480100${n}`);
    await one.says("Goes in English and Hindi.");
    const call = await missed(world[0], ravi);
    const [first] = await until(async () => {
      const sent = await taken(FIRST, ravi);
      return sent.length && sent;
    }, "the missed call brought no message");
    must(first.template === MISSED && first.language === "en" && first.values.join() === "Lakshmi Traders", "the wrong words");
    await one.says(/Last sent/);
    await happen("again", { job: call.job, payload: call.payload });
    await pause(settledAfter);
    must((await taken(FIRST, ravi)).length === 1, "a job done twice messaged the person twice");
    ok("a missed call: one message, from the client's number, however often the job runs");

    await one.flip(/Save our number/, "save_number_message");
    await booked(world[0], sita);
    const [saved] = await until(async () => {
      const sent = await taken(FIRST, sita);
      return sent.length && sent;
    }, "the booking brought no message");
    must(saved.template === SAVE && saved.language === "hi" && /^\+9180\d{8}$/.test(saved.values[1]), "not the calling number, in the caller's language");
    await booked(world[0], sita);
    await pause(settledAfter);
    must((await taken(FIRST, sita)).length === 1, "the second booking asked the caller again");
    await one.shot("8-callers-on", one.panel);
    // The same switch on the screen about the numbers: one state, shown in two places.
    const [whatsapp, numbers] = [one.page, await one.context.newPage()];
    one.page = numbers;
    await numbers.goto(`${SITE}/c/${one.who.slug}/phone-number`, { timeout: 180_000 });
    const asks = numbers.locator("section").filter({ has: numbers.getByRole("heading", { name: "Ask callers to save your number" }) }).last();
    await asks.getByText("Goes in English and Hindi.").waitFor({ timeout: 60_000 });
    must(await asks.getByRole("switch", { name: /Save our number/ }).isChecked(), "the other screen says off");
    await one.shot("8-callers-phone-number", asks);
    await numbers.close();
    one.page = whatsapp;
    ok("save our number: in the caller's Hindi, once ever");

    await control("fail", { send: ["silent"] });
    await missed(world[0], late);
    await until(async () => (await taken(FIRST, late)).length, "never asked");
    await one.history(["Missed your call", "WhatsApp did not answer. Check the chat."]);
    await one.closeDrawer();
    must((await taken(FIRST, late)).length === 1, "a message nobody confirmed was sent again");
    ok("Meta took it and never answered: shown as not confirmed, and not sent again");

    await control("fail", { send: [[500, 131000]] });
    await missed(world[0], gopi);
    await until(async () => (await taken(FIRST, gopi)).length, "the retry never came", 90_000);
    await pause(settledAfter);
    must((await taken(FIRST, gopi)).length === 1, "the retry went twice");
    ok("Meta could not send it just then: tried again, and sent once");

    await status(FIRST, "failed", 1, { id: first.id, errors: [{ code: 131026, title: "Message undeliverable" }] });
    const drawer = await one.history(["Not delivered", "WhatsApp could not deliver it to this person."], ["Save our number", "Sent"]);
    await one.shot("8-callers-history", drawer);
    await one.closeDrawer();
    ok("Meta's later report turns that one row to Not delivered");

    await control("fail", { send: [[400, 131042]] });
    await missed(world[0], uma);
    await one.says("Meta could not take payment.");
    must((await one.panel.getByRole("link", { name: "Fix payment in Meta" }).count()) === 1, "not one way to pay");
    await one.sees("Payment problem");
    await one.shot("8-callers-payment", one.panel);
    await pause(settledAfter);
    must((await taken(FIRST, uma)).length === 0, "an unpaid message went");
    await status(FIRST, "delivered", 30, BILLED);
    await one.says("Goes in English and Hindi.");
    ok("Meta refuses it over payment: said once with its button, and gone when Meta bills again");
  },

  /** Meta turns the message down, then takes it back. */
  async refused({ one }) {
    const person = "+919848010021";
    for (const language of ["en", "hi"]) {
      await control("set", { waba: FIRST.waba, templates: { [`${MISSED}:${language}`]: "REJECTED" } });
      await verdict(FIRST, MISSED, language, "REJECTED", { at: 60, reason: "PROMOTIONAL" });
      if (language === "en") {
        await one.says("English callers get nothing. Meta did not approve the English message.");
        await one.says("Goes in Hindi.");
        await one.shot("8-callers-english", one.panel);
        ok("only the English refused: the row says who gets nothing, and why");
      }
    }
    await one.says(/Meta did not approve this message\./);
    await one.says("On, but nothing is sent until this is fixed.");
    await one.shot("8-callers-refused", one.panel);
    await missed(world[0], person);
    await one.history(["Missed your call", "Meta did not approve the message."]);
    await one.closeDrawer();
    must((await taken(FIRST, person)).length === 0, "a refused message went");
    ok("refused by Meta: nothing is sent, the row says so, and its button opens Meta");
    for (const language of ["en", "hi"]) {
      await control("set", { waba: FIRST.waba, templates: { [`${MISSED}:${language}`]: "APPROVED" } });
      await verdict(FIRST, MISSED, language, "APPROVED", { at: 70 });
    }
    await one.gone("On, but nothing is sent until this is fixed.");
  },

  /** Deleted at Meta on purpose: it stays deleted until the owner asks for it back. */
  async gone({ one }) {
    const ours = async () => Object.keys((await held(FIRST)).templates).filter((k) => k.startsWith(MISSED)).sort();
    await control("set", { waba: FIRST.waba, delete: [MISSED] });
    for (const language of ["en", "hi"]) await verdict(FIRST, MISSED, language, "DELETED", { at: 80 });
    await one.says("This message was removed at Meta.");
    await one.shot("8-callers-removed", one.panel);
    const { walk } = await happen("before", { tenant: world[0].tenant, names: [] });
    must(walk.startsWith("queued:0 "), `the hourly walk sent it back: ${walk}`);
    await pause(settledAfter);
    must((await ours()).length === 0, "a message the owner deleted came back by itself");
    await one.panel.getByRole("button", { name: "Send it again: Missed your call" }).click();
    await one.says(/Meta is checking this message/);
    must((await ours()).join() === `${MISSED}_2:en,${MISSED}_2:hi`, "not sent under a name Meta takes");
    await control("set", { waba: FIRST.waba, templates: Object.fromEntries((await ours()).map((k) => [k, "APPROVED"])) });
    for (const language of ["en", "hi"]) await verdict(FIRST, `${MISSED}_2`, language, "APPROVED", { at: 90 });
    await one.gone("Meta is checking this message");
    ok("deleted at Meta: never sent back by itself, and one press sends it under a new name");
  },

  /** An account connected before these messages existed, and Meta's word that never came. */
  async older({ one }) {
    const names = [MISSED, `${MISSED}_2`, SAVE];
    await control("set", { waba: FIRST.waba, forget: names });
    const { walk } = await happen("before", { tenant: world[0].tenant, names });
    must(walk.startsWith("queued:1 "), `the hourly walk found ${walk}`);
    const made = await until(async () => {
      const keys = Object.keys((await held(FIRST)).templates).filter((k) => k.startsWith(MISSED) || k.startsWith(SAVE));
      return keys.length === 4 && keys;
    }, "the messages did not reach Meta");
    await one.says(/Meta is checking this message/);
    ok("an account connected earlier is given the new messages by the hourly walk");
    await control("set", { waba: FIRST.waba, templates: Object.fromEntries(made.map((k) => [k, "APPROVED"])) });
    await pause(settledAfter);
    await one.says(/Meta is checking this message/);
    const checks = async () => (await control("state")).asked.filter((a) => a === "template_status").length;
    const already = await checks();
    const { due } = await happen("day", { tenant: world[0].tenant });
    must(due === 4, `${due} templates were due their daily check`);
    await until(async () => (await one.panel.getByText("Goes in English and Hindi.").count()) === 2, "the messages never came back");
    // More than one each when the check that sending them queued falls due in the same moment.
    must((await checks()) - already >= 4, "Meta was not asked for each");
    ok("Meta approved them and no webhook came: the daily check finds out");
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
    await control("set", { waba: FIRST.waba, block: { WABA: 131031 } });
    await one.press("Check now");
    await one.says("Your WhatsApp number can't send yet.");
    await one.shot("8-callers-blocked", one.panel);
    const before = (await taken(FIRST)).length;
    await missed(world[0], "+919848010041");
    await pause(settledAfter);
    must((await taken(FIRST)).length === before, "a number Meta blocks sent a message");
    await control("set", { waba: FIRST.waba, block: {} });
    await status(FIRST, "delivered", 35);
    await one.gone("Meta says this number can't send yet");
    ok("blocked: nothing is sent or charged; a message delivered since clears it by itself");
    const ends = Math.floor(Date.now() / 1000) + 3 * 86_400;
    await event(FIRST, "account_update", {
      event: "ACCOUNT_RESTRICTION",
      restriction_info: [{ restriction_type: "RESTRICTED_BIZ_INITIATED_MESSAGING", expiration: ends }],
    }, { at: 36 });
    await one.sees("Meta has stopped your number starting chats for now.");
    await one.says("Your WhatsApp number can't send yet.");
    await one.press("Check now");
    await one.gone("Meta has stopped your number starting chats for now.");
    ok("a restriction stops the number, and it sends again once Meta shows it clear");
  },

  async payment({ one }) {
    await status(FIRST, "delivered", 50, BILLED);
    await one.sees("Meta last billed a message on");
    ok("working, once Meta has billed a message");
    await one.shot("3-connected");
    await one.shot("9-accounts-connected", one.accounts);
    await status(FIRST, "failed", 60, UNPAID);
    await one.sees("Payment problem");
    must((await one.page.locator("#whatsapp").getByRole("link", { name: "Fix payment in Meta" }).count()) === 1, "not one way to fix it");
    await status(FIRST, "read", 55, BILLED);
    await new Promise((r) => setTimeout(r, 2500));
    await one.sees("Payment problem");
    ok("a problem when Meta refuses one; an older message read late does not hide it");
    await one.shot("4-problem-payment");
    await status(FIRST, "delivered", 70, BILLED);
    await one.gone("Payment problem");
    await status(FIRST, "failed", 80, UNPAID);
    await one.sees("Payment problem");
    await status(FIRST, "sent", 90, BILLED);
    await one.gone("Payment problem");
    ok("working again after the next billed message, whichever report carries the price");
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
    const old = (await held(FIRST)).pin;
    await one.press("Set a new PIN");
    const asks = one.page.getByRole("dialog", { name: "Set a new PIN?" });
    await one.shot("10-new-pin-asked", asks);
    await asks.getByRole("button", { name: "Set a new PIN" }).click();
    await one.sees("Save your WhatsApp PIN now");
    const fresh = (await held(FIRST)).pin;
    must(fresh !== old, "Meta still holds the old PIN");
    await one.sees(fresh);
    await one.shot("10-new-pin");
    await one.press("I saved it");
    await one.gone(fresh);
    ok("a lost PIN: the owner sets a new one, sees the one Meta holds, once");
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
    await one.says("Your WhatsApp has to be connected again.");
    await one.shot("8-callers-reconnect", one.panel);
    const before = (await taken(FIRST)).length;
    await missed(world[0], "+919848010031");
    await pause(settledAfter);
    must((await taken(FIRST)).length === before, "a removed account sent a message");
    ok("removed in Meta: nothing is sent, and the switches say why");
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
    // The count is of the ready-made ones; the owner's own message is back under its name.
    const total = Object.keys((await held(FIRST)).templates).filter((key) => key.startsWith("whyb_")).length;
    await one.sees(new RegExp(`of ${total} approved`), 60_000);
    await one.sees("order ready");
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

  /** One client's message goes from that client's number, with both connected. */
  async apart({ one, two }) {
    const person = "+919848020009";
    const others = (await taken(FIRST)).length;
    const waiting = Object.keys((await held(SECOND)).templates);
    await control("set", { waba: SECOND.waba, templates: Object.fromEntries(waiting.map((k) => [k, "APPROVED"])) });
    await happen("day", { tenant: world[1].tenant });
    await two.says("Goes in English and Hindi.");
    await two.flip(/Missed your call/, "missed_call_message");
    await missed(world[1], person);
    const [sent] = await until(async () => {
      const mine = await taken(SECOND, person);
      return mine.length && mine;
    }, "the second client's message never went");
    must(sent.values.join() === "Sri Homes", "another business's name");
    must((await taken(FIRST)).length === others, "it left on the first client's number");
    must((await throughKeys()).length === 2, "it went through the key instead of the connected WhatsApp");
    await one.history();
    must(!(await one.page.getByRole("dialog").innerText()).includes(person.slice(-4)), "a neighbour's history has it");
    await one.closeDrawer();
    ok("each client's message leaves on its own number and shows in its own history");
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
    // The keys pasted above have a Disconnect each.
    await two.page.locator("#whatsapp").getByRole("button", { name: "Disconnect" }).click();
    await two.sees("Nothing is being sent from this number now.");
    await two.page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click();
    await two.sees("I'm new to WhatsApp Business");
    ok("what we can no longer see is not shown as current, and Disconnect takes the number off");
  },
};

/** What AiSensy and Interakt were asked in this walk. */
const asksBefore = (await control("state")).elsewhere.length;
const throughKeys = async () => (await control("state")).elsewhere.slice(asksBefore);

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
      if (shots) await (["faults", "apart", "longest", "leave"].includes(name) ? two : one).page.screenshot({ path: join(shots, `fault-${name}.png`), fullPage: true }).catch(() => undefined);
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
