import type { HarnessConfig, ProjectMap, RepoManifest, RiskArea } from "@iknowkungfu/schemas";

export interface DocContext {
  /** Project display name (root dir basename or package name). */
  name: string;
  manifest: RepoManifest;
  map: ProjectMap;
  config: HarnessConfig;
}

const globCache = new Map<string, RegExp>();

/** `**`, `*`, `?` and `{a,b}`. Brackets and parentheses are literal: they are route folders in Next.js. */
function globToRegExp(glob: string): RegExp {
  const cached = globCache.get(glob);
  if (cached) return cached;
  const braces = /^[^{}]*(?:\{[^{}]*\}[^{}]*)*$/.test(glob);
  let inBrace = false;
  const source = glob.replace(/\*\*\/|\*\*|[\s\S]/g, (t) => {
    if (t === "**/") return "(?:.*/)?";
    if (t === "**") return ".*";
    if (t === "*") return "[^/]*";
    if (t === "?") return "[^/]";
    if (braces && t === "{") return (inBrace = true), "(?:";
    if (braces && t === "}") return (inBrace = false), ")";
    if (inBrace && t === ",") return "|";
    return t.replace(/[.+^$()|[\]{}\\]/g, "\\$&");
  });
  const re = new RegExp(`^${source}(?:/.*)?$`);
  globCache.set(glob, re);
  return re;
}

/** A path matches an area when a glob matches it or one of its parent directories. */
export function pathInArea(path: string, area: RiskArea): boolean {
  return area.paths.some((glob) => {
    const clean = glob.replace(/^\.\//, "").replace(/\/\*{0,2}$/, "");
    return path === clean || path.startsWith(`${clean}/`) || globToRegExp(clean).test(path);
  });
}

export function areasFor(path: string, areas: RiskArea[]): RiskArea[] {
  return areas.filter((a) => pathInArea(path, a));
}

/** For directories: match when the dir lies inside an area OR contains one. */
export function areasTouchingDir(dir: string, areas: RiskArea[]): RiskArea[] {
  return areas.filter(
    (a) =>
      pathInArea(dir, a) ||
      a.paths.some((glob) => glob.replace(/\/\*\*$/, "").replace(/\/\*$/, "").startsWith(`${dir}/`)),
  );
}

export function warnMark(provenance: string): string {
  if (provenance === "inferred") return " ⚠ inferred";
  if (provenance === "llm") return " 🤖 llm";
  return "";
}

export function topDependents(map: ProjectMap, n: number): Array<{ path: string; dependents: number }> {
  return map.files
    .filter((f) => f.dependents > 0)
    .sort((a, b) => b.dependents - a.dependents || a.path.localeCompare(b.path))
    .slice(0, n)
    .map((f) => ({ path: f.path, dependents: f.dependents }));
}
