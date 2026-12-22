import type { FileIndex } from "../fsindex";
import { JS_EXTS, type PyImport } from "./imports";

const INDEX_SUFFIXES = JS_EXTS.map((e) => `/index${e}`);

function posixDirname(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

function normalize(parts: string[]): string | null {
  const out: string[] = [];
  for (const part of parts.join("/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(part);
  }
  return out.join("/");
}

/** tsconfig `paths` alias like "@/*": ["./src/*"] — only simple prefix/* patterns supported. */
export interface JsAliases {
  entries: Array<{ prefix: string; targets: string[] }>;
}

export function parseTsconfigAliases(index: FileIndex): JsAliases {
  const raw = index.read("tsconfig.json");
  if (raw === null) return { entries: [] };
  let json: unknown;
  try {
    // tsconfig is JSONC — strip comments and trailing commas leniently.
    json = JSON.parse(
      // Strings are matched first so globs like "@/*" and "**/*.ts" are not taken for comments.
      raw
        .replace(/("(?:[^"\\]|\\.)*")|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (_, str?: string) => str ?? "")
        .replace(/("(?:[^"\\]|\\.)*")|,(?=\s*[}\]])/g, (_, str?: string) => str ?? ""),
    );
  } catch {
    return { entries: [] };
  }
  const co = (json as Record<string, unknown>)?.compilerOptions as Record<string, unknown> | undefined;
  const paths = co?.paths as Record<string, unknown> | undefined;
  if (!paths) return { entries: [] };
  const baseUrl = typeof co?.baseUrl === "string" ? co.baseUrl.replace(/^\.\//, "").replace(/\/$/, "") : "";
  const entries: JsAliases["entries"] = [];
  for (const [pattern, targets] of Object.entries(paths)) {
    if (!pattern.endsWith("/*") || !Array.isArray(targets)) continue;
    const prefix = pattern.slice(0, -1); // keep trailing "/"
    const resolved = targets
      .filter((t): t is string => typeof t === "string" && t.endsWith("/*"))
      .map((t) => {
        const base = t.slice(0, -1).replace(/^\.\//, "");
        return baseUrl ? `${baseUrl}/${base}` : base;
      });
    if (resolved.length > 0) entries.push({ prefix, targets: resolved });
  }
  return { entries };
}

function tryFile(index: FileIndex, candidate: string): string | null {
  if (index.has(candidate)) return candidate;
  // TypeScript ESM imports name the compiled file: "./cart.js" means cart.ts.
  const compiled = candidate.match(/^(.*)\.([cm]?)js(x?)$/);
  if (compiled) {
    const [, base, module, jsx] = compiled;
    for (const ext of jsx ? ["tsx"] : module ? [`${module}ts`] : ["ts", "tsx"]) if (index.has(`${base}.${ext}`)) return `${base}.${ext}`;
  }
  for (const ext of JS_EXTS) if (index.has(candidate + ext)) return candidate + ext;
  for (const suffix of INDEX_SUFFIXES) if (index.has(candidate + suffix)) return candidate + suffix;
  return null;
}

/** Resolve a JS import specifier to a repo-internal file; null for packages/unresolvable. */
export function resolveJsImport(index: FileIndex, fromFile: string, spec: string, aliases: JsAliases): string | null {
  if (spec.startsWith(".")) {
    const joined = normalize([posixDirname(fromFile), spec]);
    return joined === null ? null : tryFile(index, joined);
  }
  for (const { prefix, targets } of aliases.entries) {
    if (!spec.startsWith(prefix)) continue;
    const rest = spec.slice(prefix.length);
    for (const target of targets) {
      const hit = tryFile(index, normalize([target + rest]) ?? "");
      if (hit) return hit;
    }
  }
  return null;
}

function pyModule(index: FileIndex, dir: string, parts: string[]): string | null {
  const full = [dir, ...parts].filter(Boolean).join("/");
  if (full === "") return null;
  if (parts.length > 0 && index.has(`${full}.py`)) return `${full}.py`;
  return index.has(`${full}/__init__.py`) ? `${full}/__init__.py` : null;
}

/** Folders Python would search from this file: its nearest non-package parents, then a `src/` layout. */
function pySearchRoots(index: FileIndex, fromFile: string): string[] {
  const roots: string[] = [];
  for (let dir = posixDirname(fromFile); dir !== ""; dir = posixDirname(dir)) if (!index.has(`${dir}/__init__.py`)) roots.push(dir);
  return [...roots, "", "src"];
}

/** Resolve one Python import to repo files; relative dots resolve against the importer. */
export function resolvePyImport(index: FileIndex, fromFile: string, imp: PyImport): string[] {
  const [, dots = "", dotted = ""] = imp.module.match(/^(\.*)(.*)$/) ?? [];
  const parts = dotted === "" ? [] : dotted.split(".");
  let roots: string[];
  if (dots === "") roots = pySearchRoots(index, fromFile);
  else {
    let dir = posixDirname(fromFile);
    for (let i = 1; i < dots.length; i++) dir = posixDirname(dir);
    roots = [dir];
  }
  for (const dir of roots) {
    // `from pkg import mod` may name a submodule; anything else lives in pkg itself.
    const submodules = imp.names.map((name) => pyModule(index, dir, [...parts, name]));
    const own = pyModule(index, dir, parts);
    const hits = submodules.filter((f): f is string => f !== null);
    if (own && hits.length < Math.max(1, imp.names.length)) hits.push(own);
    if (hits.length > 0) return hits;
  }
  return [];
}
