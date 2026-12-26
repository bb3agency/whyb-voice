import { resolve as resolvePath, sep } from "node:path";

import ts from "typescript";

import { WEB_ROOT } from "./copyScan";

/** As the compiler names a file: with forward slashes on Windows too. */
const resolve = (...parts: string[]) => resolvePath(...parts).split(sep).join("/");

/**
 * EVERY REQUEST THE APP MAKES, read off the program: its method, its path and the fields of
 * its body.
 *
 * `apiRequest(session, path, { method, body })` takes a plain string, so the compiler cannot
 * say which route a call reaches, and a grep cannot either: most calls sit behind a hook or a
 * helper that is handed a part of the path. So this follows the values. A path is folded to
 * its literal text with `{}` for what is only known at run time; where the text depends on a
 * parameter, the helper's own callers are folded in its place.
 */

export interface ApiCall {
  where: string;
  /** The hook or component the request is made in, for `openPaths`. */
  owner: ts.Symbol | undefined;
  methods: string[];
  /** `{}` stands for one segment, or for a query string at the end. */
  paths: string[];
  /** The body's fields, or null where the call sends none or its type has none to read. */
  body: string[] | null;
}

/** What one parameter was given: its folded text, and the expression where a member is read. */
interface Bound {
  texts: string[];
  value?: ts.Expression;
  env?: Env;
  /** The outer parameter it was passed on from, still unknown. */
  open?: boolean;
}
type Env = ReadonlyMap<ts.Symbol, Bound>;
type Fn = ts.FunctionLikeDeclaration & { body: ts.ConciseBody };

/** Marks a parameter inside a folded text: `\u0001name\u0001`. */
const P = "\u0001";
const MAX_TEXTS = 64;

interface Arguments {
  path: number;
  options: number;
  /** What the request is sent with when the call names no method. */
  method: string;
}
interface Sink extends Arguments {
  file: string;
  name: string;
}

const SINKS: readonly Sink[] = [
  { file: "src/lib/api/client.ts", name: "apiRequest", path: 1, options: 2, method: "GET" },
  { file: "src/lib/api/client.ts", name: "openEventStream", path: 1, options: 2, method: "GET" },
  { file: "src/lib/api/client.ts", name: "apiUpload", path: 1, options: 3, method: "POST" },
  { file: "src/lib/authn/transport.ts", name: "authnRequest", path: 0, options: 1, method: "GET" },
];

/** A surface's own request functions (`lib/authn/realm.ts`), which put the surface before the path. */
const SURFACE = {
  file: "src/lib/authn/realm.ts",
  name: "RealmAuthn",
  members: ["request", "rotatingRequest"],
  before: { adminAuthn: "/v1/auth/admin", clientAuthn: "/v1/auth/client" } as Record<string, string>,
};

const uniq = (texts: readonly string[]) => [...new Set(texts)].slice(0, MAX_TEXTS);

function bare(node: ts.Expression): ts.Expression {
  let at = node;
  while (
    ts.isParenthesizedExpression(at) ||
    ts.isAsExpression(at) ||
    ts.isNonNullExpression(at) ||
    ts.isSatisfiesExpression(at)
  )
    at = at.expression;
  return at;
}

export function apiCalls(program: ts.Program): ApiCall[] {
  const checker = program.getTypeChecker();
  const src = resolve(WEB_ROOT, "src");
  const sources = program.getSourceFiles().filter((file) => file.fileName.startsWith(src) && !file.isDeclarationFile);

  function symbolOf(node: ts.Node): ts.Symbol | undefined {
    if (ts.isShorthandPropertyAssignment(node.parent)) return checker.getShorthandAssignmentValueSymbol(node.parent);
    const symbol = checker.getSymbolAtLocation(node);
    return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  }
  const calleeOf = (call: ts.CallExpression) =>
    symbolOf(ts.isPropertyAccessExpression(call.expression) ? call.expression.name : call.expression);

  function functionOf(node: ts.Node | undefined): Fn | null {
    if (!node) return null;
    if (ts.isFunctionLike(node) && "body" in node && node.body) return node as Fn;
    if ((ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) && node.initializer) {
      const value = bare(node.initializer);
      if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) return value;
    }
    return null;
  }

  function returnsOf(fn: Fn): ts.Expression[] {
    if (!ts.isBlock(fn.body)) return [fn.body];
    const found: ts.Expression[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isReturnStatement(node) && node.expression) found.push(node.expression);
      if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
    };
    ts.forEachChild(fn.body, visit);
    return found;
  }

  /** The text of a string-literal type or a union of them, e.g. a `"accept" | "dismiss"`. */
  function literalTypes(node: ts.Expression): string[] | null {
    const type = checker.getTypeAtLocation(node);
    const parts = (type.isUnion() ? type.types : [type]).filter(
      (part) => !(part.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)),
    );
    const texts = parts.flatMap((part) => (part.isStringLiteral() ? [part.value] : []));
    return texts.length > 0 && texts.length === parts.length && texts.length < 12 ? texts : null;
  }

  /** The value of `name` in an object literal, through a spread or a const that holds one. */
  function member(node: ts.Expression | undefined, name: string, depth = 0): ts.Expression | undefined {
    if (!node || depth > 6) return undefined;
    const at = bare(node);
    if (ts.isObjectLiteralExpression(at)) {
      let value: ts.Expression | undefined;
      for (const property of at.properties) {
        if (ts.isPropertyAssignment(property) && property.name.getText().replace(/["']/g, "") === name)
          value = property.initializer;
        else if (ts.isShorthandPropertyAssignment(property) && property.name.text === name) value = property.name;
        else if (ts.isSpreadAssignment(property)) value = member(property.expression, name, depth + 1) ?? value;
      }
      return value;
    }
    if (ts.isIdentifier(at)) {
      const declared = symbolOf(at)?.valueDeclaration;
      return declared && ts.isVariableDeclaration(declared) ? member(declared.initializer, name, depth + 1) : undefined;
    }
    if (ts.isConditionalExpression(at))
      return member(at.whenTrue, name, depth + 1) ?? member(at.whenFalse, name, depth + 1);
    return undefined;
  }

  function bind(fn: Fn, call: ts.CallExpression, outer: Env | undefined): Env {
    const env = new Map<ts.Symbol, Bound>();
    fn.parameters.forEach((parameter, index) => {
      const symbol = checker.getSymbolAtLocation(parameter.name);
      if (!symbol) return;
      const given = call.arguments[index];
      if (!given) {
        env.set(symbol, { texts: parameter.initializer ? fold(parameter.initializer, undefined) : [""] });
        return;
      }
      const passed = ts.isIdentifier(given) ? symbolOf(given) : undefined;
      const known = passed && outer?.get(passed);
      if (known) env.set(symbol, known);
      else
        env.set(symbol, {
          texts: fold(given, outer),
          value: given,
          env: outer,
          open: Boolean(passed?.valueDeclaration && ts.isParameter(passed.valueDeclaration)),
        });
    });
    return env;
  }

  /** The texts of `name` in what a call returns, or null where its function cannot be read. */
  function returned(call: ts.CallExpression, name: string, env: Env | undefined, depth: number): string[] | null {
    const symbol = calleeOf(call);
    const bound = symbol && env?.get(symbol);
    if (symbol && !bound && symbol.valueDeclaration && ts.isParameter(symbol.valueDeclaration))
      return [`${P}${symbol.name}${P}`];
    const fn = bound?.value ? functionOf(bare(bound.value)) : functionOf(symbol?.valueDeclaration);
    if (!fn) return null;
    const inner = bind(fn, call, env);
    const merged = new Map([...(bound?.env ?? []), ...inner]);
    const texts = returnsOf(fn).flatMap((value) => {
      const found = member(value, name);
      return found ? fold(found, merged, depth + 1) : [];
    });
    return texts.length > 0 ? uniq(texts) : null;
  }

  function fold(node: ts.Expression, env: Env | undefined, depth = 0): string[] {
    if (depth > 14) return ["{}"];
    const at = bare(node);
    if (ts.isStringLiteralLike(at)) return [at.text];
    if (ts.isTemplateExpression(at)) {
      let texts = [at.head.text];
      for (const span of at.templateSpans) {
        const values = uniq(fold(span.expression, env, depth + 1)).slice(0, 8);
        texts = uniq(texts.flatMap((text) => values.map((value) => text + value + span.literal.text)));
      }
      return texts;
    }
    if (ts.isBinaryExpression(at)) {
      const [left, right] = [fold(at.left, env, depth + 1), fold(at.right, env, depth + 1)];
      if (at.operatorToken.kind === ts.SyntaxKind.PlusToken) return uniq(left.flatMap((l) => right.map((r) => l + r)));
      return uniq([...left, ...right]);
    }
    if (ts.isConditionalExpression(at))
      return uniq([...fold(at.whenTrue, env, depth + 1), ...fold(at.whenFalse, env, depth + 1)]);
    if (ts.isIdentifier(at)) return foldName(at, env, depth);
    if (ts.isPropertyAccessExpression(at)) {
      const holder = ts.isIdentifier(at.expression) ? symbolOf(at.expression) : undefined;
      const bound = holder && env?.get(holder);
      const given = bound?.value && member(bound.value, at.name.text);
      if (given) return fold(given, bound.env, depth + 1);
      const declared = symbolOf(at.name)?.valueDeclaration;
      if (declared && ts.isPropertyAssignment(declared)) return fold(declared.initializer, env, depth + 1);
      if (holder?.valueDeclaration && ts.isParameter(holder.valueDeclaration))
        return literalTypes(at) ?? [`${P}${holder.name}${P}`];
      return literalTypes(at) ?? ["{}"];
    }
    if (ts.isElementAccessExpression(at) && ts.isIdentifier(at.expression)) {
      const declared = symbolOf(at.expression)?.valueDeclaration;
      const table = declared && ts.isVariableDeclaration(declared) && declared.initializer && bare(declared.initializer);
      if (table && ts.isObjectLiteralExpression(table))
        return uniq(table.properties.flatMap((each) => (ts.isPropertyAssignment(each) ? fold(each.initializer, env, depth + 1) : ["{}"])));
    }
    if (ts.isCallExpression(at)) {
      const callee = at.expression;
      if (/^(encodeURIComponent|String)$/.test(callee.getText()) && at.arguments[0])
        return fold(at.arguments[0], env, depth + 1).map((text) => (text.includes(P) ? "{}" : text));
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === "replace" && at.arguments[0]) {
        const what = fold(at.arguments[0], env, depth + 1)[0]!;
        return fold(callee.expression, env, depth + 1).map((text) => text.split(what).join("{}"));
      }
      const fn = functionOf(calleeOf(at)?.valueDeclaration);
      if (fn) {
        const inner = bind(fn, at, env);
        const texts = returnsOf(fn).flatMap((value) => fold(value, inner, depth + 1));
        if (texts.length > 0) return uniq(texts);
      }
    }
    return literalTypes(at) ?? ["{}"];
  }

  function foldName(at: ts.Identifier, env: Env | undefined, depth: number): string[] {
    const symbol = symbolOf(at);
    const declared = symbol?.valueDeclaration;
    if (!symbol || !declared) return ["{}"];
    const bound = env?.get(symbol);
    if (bound) {
      const known = bound.texts.every((text) => !text.includes(P) && !text.includes("{}"));
      return known ? bound.texts : (literalTypes(at) ?? bound.texts);
    }
    if (ts.isVariableDeclaration(declared) && declared.initializer) return fold(declared.initializer, env, depth + 1);
    if (ts.isBindingElement(declared) && ts.isObjectBindingPattern(declared.parent)) {
      const from = declared.parent.parent;
      const call = ts.isVariableDeclaration(from) && from.initializer ? bare(from.initializer) : undefined;
      const name = (declared.propertyName ?? declared.name).getText();
      const texts = call && ts.isCallExpression(call) ? returned(call, name, env, depth) : null;
      if (texts) return texts;
    }
    if (ts.isParameter(declared)) return literalTypes(at) ?? [`${P}${symbol.name}${P}`];
    return literalTypes(at) ?? ["{}"];
  }

  const callsOf = new Map<ts.Symbol, ts.CallExpression[]>();
  for (const file of sources) {
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const symbol = calleeOf(node);
        if (symbol) callsOf.set(symbol, [...(callsOf.get(symbol) ?? []), node]);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }

  interface Request {
    methods: string[];
    paths: string[];
    body?: ts.Expression;
    /** The options came whole from a parameter nobody has filled in yet. */
    openOptions?: string;
  }

  function requestAt(sink: Arguments, call: ts.CallExpression, env: Env | undefined): Request | null {
    const path = call.arguments[sink.path];
    if (!path) return null;
    const paths = uniq(fold(path, env));
    let options: ts.Expression | undefined = call.arguments[sink.options];
    let inside = env;
    const symbol = options && ts.isIdentifier(options) ? symbolOf(options) : undefined;
    if (symbol?.valueDeclaration && ts.isParameter(symbol.valueDeclaration)) {
      const bound = env?.get(symbol);
      if (!bound || bound.open) return { methods: [], paths, openOptions: symbol.name };
      options = bound.value;
      inside = bound.env;
    }
    const method = member(options, "method");
    return {
      methods: method ? uniq(fold(method, inside)) : [sink.method],
      paths,
      body: member(options, "body"),
    };
  }

  /** The parameters a request still waits for: glued to a segment, or the whole of the path. */
  function waitingFor(request: Request): string[] {
    const glued = new RegExp(`(?:^|[^/${P}?=&])${P}([^${P}.]+)`, "g");
    const names = request.paths.flatMap((path) => [...path.split("?")[0]!.matchAll(glued)].map((found) => found[1]!));
    names.push(...request.methods.flatMap((method) => [...method.matchAll(new RegExp(`${P}([^${P}.]+)`, "g"))].map((m) => m[1]!)));
    return request.openOptions ? [...names, request.openOptions] : names;
  }

  function enclosing(call: ts.CallExpression, names: readonly string[]): { fn: Fn; symbol: ts.Symbol } | null {
    for (let node: ts.Node = call.parent; node; node = node.parent) {
      if (!ts.isFunctionLike(node)) continue;
      const holder = node.parent;
      const name =
        node.name ?? (ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder) ? holder.name : undefined);
      if (!name || !node.parameters.some((parameter) => names.includes(parameter.name.getText()))) continue;
      const symbol = checker.getSymbolAtLocation(name);
      return symbol ? { fn: node as Fn, symbol } : null;
    }
    return null;
  }

  const found: ApiCall[] = [];
  function record(call: ts.CallExpression, request: Request): void {
    const file = call.getSourceFile();
    const type = request.body && checker.getTypeAtLocation(request.body);
    const parts = type ? (type.isUnion() ? type.types : [type]) : [];
    const plain = parts.every((part) => part.flags & (ts.TypeFlags.Object | ts.TypeFlags.Undefined));
    const fields = parts.flatMap((part) => checker.getPropertiesOfType(part).map((property) => property.name));
    found.push({
      owner: topLevel(call, checker),
      where: `${file.fileName.slice(WEB_ROOT.length + 1)}:${file.getLineAndCharacterOfPosition(call.getStart()).line + 1}`,
      methods: request.methods.length > 0 ? request.methods : ["?"],
      paths: uniq(request.paths.map((path) => path.replace(new RegExp(`${P}[^${P}]*${P}`, "g"), "{}"))),
      body: plain && fields.length > 0 ? uniq(fields) : null,
    });
  }

  type Reader = (call: ts.CallExpression, env: Env | undefined) => Request | null;
  function walk(symbol: ts.Symbol, read: Reader, seen: ReadonlySet<ts.Symbol>): void {
    for (const call of callsOf.get(symbol) ?? []) {
      const request = read(call, undefined);
      if (!request) continue;
      const names = waitingFor(request);
      const outer = names.length > 0 ? enclosing(call, names) : null;
      // A helper is judged by its callers, not by the half of a path it holds itself.
      if (!outer || seen.has(outer.symbol) || !callsOf.has(outer.symbol)) {
        if (!outer || !seen.has(outer.symbol)) record(call, request);
        continue;
      }
      walk(outer.symbol, (at, env) => read(call, bind(outer.fn, at, env)), new Set([...seen, outer.symbol]));
    }
  }

  for (const sink of SINKS) {
    const file = program.getSourceFile(resolve(WEB_ROOT, sink.file));
    const exported = file && checker.getSymbolAtLocation(file);
    const symbol = exported && checker.getExportsOfModule(exported).find((each) => each.name === sink.name);
    if (!symbol) throw new Error(`${sink.file} no longer exports ${sink.name}`);
    walk(symbol, (call, env) => requestAt(sink, call, env), new Set([symbol]));
  }
  const surface = program.getSourceFile(resolve(WEB_ROOT, SURFACE.file));
  const shape = surface?.statements.find((each) => ts.isInterfaceDeclaration(each) && each.name.text === SURFACE.name);
  if (!shape || !ts.isInterfaceDeclaration(shape)) throw new Error(`${SURFACE.file} no longer declares ${SURFACE.name}`);
  for (const each of shape.members) {
    const symbol = each.name && checker.getSymbolAtLocation(each.name);
    if (!symbol || !SURFACE.members.includes(symbol.name)) continue;
    const sink = { path: 0, options: 1, method: "GET" };
    const read: Reader = (call, env) => {
      const request = requestAt(sink, call, env);
      const before = ts.isPropertyAccessExpression(call.expression)
        ? SURFACE.before[call.expression.expression.getText()]
        : undefined;
      return request && { ...request, paths: request.paths.map((path) => `${before ?? "{}"}${path}`) };
    };
    walk(symbol, read, new Set([symbol]));
  }
  return found;
}

/** The top-level function, component or const a node stands in. */
function topLevel(node: ts.Node, checker: ts.TypeChecker): ts.Symbol | undefined {
  let at = node;
  while (at.parent && !ts.isSourceFile(at.parent)) at = at.parent;
  if (ts.isVariableStatement(at)) {
    const held = at.declarationList.declarations.find((each) => each.pos <= node.pos && node.end <= each.end);
    return held && checker.getSymbolAtLocation(held.name);
  }
  const name = (at as ts.DeclarationStatement).name;
  return name && checker.getSymbolAtLocation(name);
}

/** What a component asks before it offers an act, read off its own text. `useActAccess` names an act
 *  the server withholds from every view-as session, and reading `impersonateOrg` or `impersonating`
 *  is asking by hand. */
const HOLDS_AN_OPERATOR = /\buseOwnAccess\(|\buseActAccess\(|\buseOwnsBillingAddress\(|\bimpersonat(?:eOrg|ing)\b/;
const ASKS_THE_PERMISSION_ALONE = /\buseWriteAccess\(/;

/**
 * The components through which somebody reaches `owner` with nobody having asked whether this is an
 * operator viewing the account. Walks up from the hook to whoever uses it, then to whoever draws
 * that; the first one that asks decides for its branch. A component that asks for the permission
 * alone, and a page where nobody asked, are both answers.
 */
export function openPaths(program: ts.Program): (owner: ts.Symbol) => string[] {
  const checker = program.getTypeChecker();
  const src = resolve(WEB_ROOT, "src");
  const users = new Map<ts.Symbol, Set<ts.Symbol>>();
  const text = new Map<ts.Symbol, string>();
  for (const file of program.getSourceFiles()) {
    if (!file.fileName.startsWith(src) || file.isDeclarationFile) continue;
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node) && !ts.isImportSpecifier(node.parent) && !ts.isExportSpecifier(node.parent)) {
        const found = ts.isShorthandPropertyAssignment(node.parent)
          ? checker.getShorthandAssignmentValueSymbol(node.parent)
          : checker.getSymbolAtLocation(node);
        const used = found && found.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(found) : found;
        const by = topLevel(node, checker);
        if (used && by && used !== by && used.declarations?.some((each) => each.getSourceFile().fileName.startsWith(src)))
          users.set(used, (users.get(used) ?? new Set()).add(by));
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  const textOf = (symbol: ts.Symbol) => {
    const known = text.get(symbol) ?? symbol.declarations?.map((each) => each.getText()).join("\n") ?? "";
    text.set(symbol, known);
    return known;
  };
  const named = (symbol: ts.Symbol) => {
    const file = symbol.declarations?.[0]?.getSourceFile().fileName.slice(src.length + 1);
    return `${file} ${symbol.name}`;
  };
  return (owner) => {
    const open = new Set<string>();
    const seen = new Set([owner]);
    const walk = (symbol: ts.Symbol) => {
      if (HOLDS_AN_OPERATOR.test(textOf(symbol))) return;
      const drawn = [...(users.get(symbol) ?? [])];
      if (ASKS_THE_PERMISSION_ALONE.test(textOf(symbol)) || drawn.length === 0) {
        open.add(named(symbol));
        return;
      }
      for (const each of drawn) {
        if (seen.has(each)) continue;
        seen.add(each);
        walk(each);
      }
    };
    walk(owner);
    return [...open].sort();
  };
}

/** The whole app under the real tsconfig, as `pnpm typecheck` sees it. */
export function appProgram(): ts.Program {
  const config = ts.readConfigFile(resolve(WEB_ROOT, "tsconfig.json"), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, WEB_ROOT);
  const files = parsed.fileNames.filter((name) => name.includes("/src/"));
  return ts.createProgram(files, { ...parsed.options, noEmit: true });
}
