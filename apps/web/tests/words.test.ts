import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import te from "@/lib/words/te.json";
import { SAVED_GOES_LIVE_LATER } from "@/lib/api/phoneServiceCodes";
import { clientNavigation, TRIAL_AGENTS_LABEL } from "@/lib/clientNav";

/**
 * EVERY SENTENCE HAS ITS TELUGU, AND EVERY TELUGU HAS ITS SENTENCE. The calls of `say`, `sayCount`
 * and `sayWith` are read out of the source and held against `lib/words/te.json`, so a sentence
 * reworded in English, or a screen taken away, cannot leave the other half behind.
 *
 * What the server writes (`server`) is held against the server's own source by
 * `tests/telugu_words_test.py`.
 */
const SRC = join(process.cwd(), "src");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path) : /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const said = new Map<string, string>();
const notWrittenOut: string[] = [];
/** Every text the web's own code holds, for the lists that are said through `sayGiven`. */
const literals = new Set<string>();

for (const path of files(SRC)) {
  const text = readFileSync(path, "utf8");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const words = text.includes('"@/lib/words/say"');
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) literals.add(node.text);
    if (ts.isTemplateExpression(node)) {
      literals.add([node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join("{}"));
    }
    if (words && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^say(Count|With)?$/.test(node.expression.text)) {
      const sentences = node.expression.text === "sayCount" ? node.arguments.slice(1, 3) : node.arguments.slice(0, 1);
      for (const sentence of sentences) {
        const where = `${relative(SRC, path)}:${source.getLineAndCharacterOfPosition(sentence.getStart()).line + 1}`;
        if (ts.isStringLiteralLike(sentence)) said.set(sentence.text, where);
        else notWrittenOut.push(where);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

const names = (sentence: string) => [...new Set([...sentence.matchAll(/\{(\w+)\}/g)].map((found) => found[1]!))].sort();
const lists: Record<string, Record<string, string>> = te;
const everything = Object.entries(lists).flatMap(([list, pairs]) => Object.entries(pairs).map(([english, telugu]) => ({ list, english, telugu })));

/** Approved word for word (D-1378) with "త్వరలో", which the list of everyday words swaps. */
const APPROVED_WITH_THE_FORMAL_WORD = new Set(["We will call you soon"]);

/** Parts of an English word order that Telugu has no use for: said only to a screen reader ("Calls
 *  are not connecting"), or drawn as an English word before the one that follows. */
const ENGLISH_ONLY = new Set(["are", "marked", "callback"]);

describe("the Telugu words", () => {
  it("find each sentence written out where it is said", () => {
    expect(said.size).toBeGreaterThan(1500);
    expect(notWrittenOut).toEqual([]);
  });

  it("have every sentence the screens say", () => {
    const missing = [...said].filter(([sentence]) => !Object.hasOwn(te.said, sentence)).map(([sentence, where]) => `${where} ${sentence}`);
    expect(missing).toEqual([]);
  });

  it("have none the screens no longer say", () => {
    expect(Object.keys(te.said).filter((sentence) => !said.has(sentence))).toEqual([]);
  });

  it("have the whole menu, and nothing this app does not hold", () => {
    const menu = clientNavigation("asha").flatMap((group) => [group.heading, ...group.items.map((item) => item.label)]);
    const wanted = [...menu, TRIAL_AGENTS_LABEL].filter((label): label is string => label !== null && label !== "Pip");
    expect(wanted.filter((label) => !Object.hasOwn(te.menu, label))).toEqual([]);
    const held = (english: string) =>
      english === SAVED_GOES_LIVE_LATER || literals.has(english) || literals.has(english.replace(/\{\w+\}/g, "{}")) || literals.has(english.replace(/s$/, "")) || /^(New|Contacted|Interested|Won|Lost)$/.test(english);
    expect(Object.keys(te.menu).filter((english) => !held(english))).toEqual([]);
  });

  it("are never blank", () => {
    expect(everything.filter(({ telugu }) => telugu.trim() === "").map(({ english }) => english)).toEqual([]);
  });

  it("keep every figure, name and date of the sentence, and add none", () => {
    const wrong = everything.filter(
      ({ english, telugu }) => names(english).filter((name) => !ENGLISH_ONLY.has(name)).join() !== names(telugu).join(),
    );
    expect(wrong.map(({ english, telugu }) => `${english} => ${telugu}`)).toEqual([]);
  });

  it("keep figures written into the sentence as they are", () => {
    // "7 days" stays 7; Telugu has digits of its own, which nobody uses for money or time.
    const figures = (sentence: string) => (sentence.replace(/\{\w+\}/g, "").match(/\d+/g) ?? []).sort().join();
    expect(everything.filter(({ english, telugu }) => figures(english) !== figures(telugu)).map(({ english }) => english)).toEqual([]);
    expect(everything.filter(({ telugu }) => /[౦-౯]/.test(telugu)).map(({ english }) => english)).toEqual([]);
  });

  it("name the way to write to us in the same words wherever a link is drawn over them", () => {
    const link = te.said["contact us"];
    expect(everything.filter(({ english, telugu }) => /contact us/.test(english) && !telugu.includes(link)).map(({ english }) => english)).toEqual([]);
  });

  it("use the everyday words the founder approved, not the textbook ones", () => {
    const style = JSON.parse(readFileSync(join(SRC, "../../../packages/shared/src/whyb_shared/spoken_style.json"), "utf8")) as {
      languages: Record<string, { word_swaps: [string, string][]; speech_swaps: string[] }>;
    };
    const { word_swaps: swaps, speech_swaps: spoken } = style.languages["te-IN"]!;
    const letters = "\\p{Script=Telugu}\\p{M}\\u200c";
    const found = swaps
      // "అవసరం లేదు" and "ఉదయం" are everyday words as well; only a marked swap holds in any sentence (D-1143).
      .filter(([formal]) => spoken.includes(formal))
      .flatMap(([formal, everyday]) => {
        const word = new RegExp(`(?<![${letters}])${formal}(?![${letters}])`, "u");
        return everything.filter(({ english, telugu }) => word.test(telugu) && !APPROVED_WITH_THE_FORMAL_WORD.has(english)).map(({ telugu }) => `${telugu}: ${formal} is ${everyday}`);
      });
    expect(found).toEqual([]);
  });
});
