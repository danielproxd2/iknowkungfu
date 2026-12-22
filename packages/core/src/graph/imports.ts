import { init as lexerInit, parse as lexerParse } from "es-module-lexer";

export const JS_EXTS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

export function isJsFile(path: string): boolean {
  return JS_EXTS.some((e) => path.endsWith(e));
}
export function isPyFile(path: string): boolean {
  return path.endsWith(".py");
}

let lexerReady: Promise<void> | null = null;
export function initImportParser(): Promise<void> {
  lexerReady ??= lexerInit.then(() => undefined);
  return lexerReady;
}

const REQUIRE_RE = /\brequire\(\s*['"]([^'"\n]+)['"]\s*\)/g;

const JS_IMPORT_RE =
  /(?:^|\n)\s*(?:import|export)\s+(?:[^;'"]+?\s+from\s+)?['"]([^'"\n]+)['"]|require\(\s*['"]([^'"\n]+)['"]\s*\)|import\(\s*['"]([^'"\n]+)['"]\s*\)/g;

/** es-module-lexer where it parses; regex fallback for TS-heavy syntax it rejects. */
export function jsImportSpecifiers(source: string): string[] {
  try {
    const [imports] = lexerParse(source);
    const out: string[] = [];
    for (const imp of imports) if (imp.n) out.push(imp.n);
    for (const m of source.matchAll(REQUIRE_RE)) out.push(m[1]!); // CommonJS parses fine but the lexer skips it
    return out;
  } catch {
    const out: string[] = [];
    for (const m of source.matchAll(JS_IMPORT_RE)) {
      const spec = m[1] ?? m[2] ?? m[3];
      if (spec) out.push(spec);
    }
    return out;
  }
}

export interface PyImport {
  /** Dotted module ("app.models"); relative imports keep leading dots (".db", "..core.x"). */
  module: string;
  /** Names after `import` in a from-import; each may itself be a submodule. */
  names: string[];
}

const splitNames = (list: string): string[] =>
  list
    .replace(/#.*$/gm, "")
    .split(",")
    .map((part) => part.trim().split(/\s+as\s+/)[0]!)
    .filter((name) => /^[\w.]+$/.test(name));

export function pyImportSpecifiers(source: string): PyImport[] {
  const out: PyImport[] = [];
  const re = /^[ \t]*(?:from[ \t]+([\w.]+)[ \t]+import\b[ \t]*(?:\(([^)]*)\)|([^\r\n]*))|import[ \t]+([^\r\n]+))/gm;
  for (const m of source.matchAll(re)) {
    if (m[1]) out.push({ module: m[1], names: splitNames(m[2] ?? m[3] ?? "") });
    else for (const module of splitNames(m[4] ?? "")) out.push({ module, names: [] });
  }
  return out;
}
