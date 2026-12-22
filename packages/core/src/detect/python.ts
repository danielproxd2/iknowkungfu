import { parse as parseToml } from "smol-toml";
import type { CatalogCommand, Fact } from "@iknowkungfu/schemas";
import type { FileIndex } from "../fsindex";
import { EMPTY_DETECTION, framework, type StackDetection } from "./types";

const PY_FRAMEWORKS = ["fastapi", "django", "flask", "pytest"];

type Toml = Record<string, unknown>;

function get(obj: unknown, ...keys: string[]): unknown {
  let cur = obj;
  for (const k of keys) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Toml)[k];
  }
  return cur;
}

function depName(spec: string): string {
  const m = spec.match(/^[A-Za-z0-9_.-]+/);
  return (m?.[0] ?? spec).toLowerCase();
}

/** dep name → raw version spec (or null), from all the places Python puts dependencies. */
function collectDeps(toml: Toml): Map<string, string | null> {
  const deps = new Map<string, string | null>();
  const addList = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (typeof item !== "string") continue;
      const name = depName(item);
      deps.set(name, item.slice(name.length).replace(/^[\s=<>~^!]+/, "") || null);
    }
  };
  const addTable = (table: unknown) => {
    if (table === null || typeof table !== "object") return;
    for (const [name, spec] of Object.entries(table as Toml)) {
      if (name === "python") continue;
      const version =
        typeof spec === "string" ? spec : typeof get(spec, "version") === "string" ? (get(spec, "version") as string) : null;
      deps.set(name.toLowerCase(), version);
    }
  };

  addList(get(toml, "project", "dependencies"));
  const optional = get(toml, "project", "optional-dependencies");
  if (optional && typeof optional === "object") for (const list of Object.values(optional as Toml)) addList(list);
  const groups = get(toml, "dependency-groups");
  if (groups && typeof groups === "object") for (const list of Object.values(groups as Toml)) addList(list);

  addTable(get(toml, "tool", "poetry", "dependencies"));
  const poetryGroups = get(toml, "tool", "poetry", "group");
  if (poetryGroups && typeof poetryGroups === "object") {
    for (const g of Object.values(poetryGroups as Toml)) addTable(get(g, "dependencies"));
  }
  return deps;
}

type Evidence = Pick<Fact<string>, "provenance" | "source">;

/** Declared or configured pytest is a fact; a test file importing it is a strong hint (it's often never declared). */
function pytestEvidence(index: FileIndex, toml: Toml, deps: Map<string, string | null>): Evidence | null {
  if (deps.has("pytest")) return { provenance: "detected", source: "pyproject.toml#pytest" };
  if (get(toml, "tool", "pytest") !== undefined) return { provenance: "detected", source: "pyproject.toml#tool.pytest" };
  if (index.has("pytest.ini")) return { provenance: "detected", source: "pytest.ini" };
  const importsPytest = index.files.some(
    (f) =>
      /(^|\/)(test_[^/]*|[^/]*_test|conftest)\.py$/.test(f) && /^\s*(import|from)\s+pytest\b/m.test(index.read(f) ?? ""),
  );
  return importsPytest ? { provenance: "inferred", source: "heuristic:pytest-import" } : null;
}

/**
 * unittest is stdlib, so it is never declared: infer it from test files that import it.
 * `discover` only descends into packages, so a full-suite command is offered only when it reaches every file.
 */
function unittestCommand(index: FileIndex): { full: string | null } | null {
  const files = index.files.filter(
    (f) => /(^|\/)test[^/]*\.py$/.test(f) && /^\s*(import|from)\s+unittest\b/m.test(index.read(f) ?? ""),
  );
  if (files.length === 0) return null;

  const dirs = [...new Set(files.map((f) => f.split("/").slice(0, -1).join("/")))];
  let start = dirs[0]!.split("/");
  for (const d of dirs) {
    const parts = d.split("/");
    let i = 0;
    while (i < start.length && start[i] === parts[i]) i++;
    start = start.slice(0, i);
  }
  const startDir = start.join("/");
  const isPackage = (dir: string) => index.has(`${dir}/__init__.py`);
  const reachable = dirs.every((d) => {
    const parts = d === "" ? [] : d.split("/");
    for (let n = parts.length; n > (startDir === "" ? 0 : start.length); n--) {
      if (!isPackage(parts.slice(0, n).join("/"))) return false;
    }
    return true;
  });
  if (!reachable) return { full: null };
  if (startDir === "") return { full: "python -m unittest discover" };
  return { full: `python -m unittest discover -s ${startDir}${isPackage(startDir) ? " -t ." : ""}` };
}

/** `pip install -e .`, plus the extra that carries pytest when there is one. */
function editableInstall(toml: Toml): string {
  const optional = get(toml, "project", "optional-dependencies");
  const extra = Object.entries((optional ?? {}) as Toml).find(
    ([, list]) => Array.isArray(list) && list.some((d) => typeof d === "string" && depName(d) === "pytest"),
  )?.[0];
  return extra ? `pip install -e ".[${extra}]"` : "pip install -e .";
}

export function detectPython(index: FileIndex, warnings: string[]): StackDetection {
  const rawToml = index.read("pyproject.toml");
  const rawReqs = index.read("requirements.txt");
  if (rawToml === null && rawReqs === null) return EMPTY_DETECTION;

  let toml: Toml = {};
  if (rawToml !== null) {
    try {
      toml = parseToml(rawToml) as Toml;
    } catch {
      warnings.push("pyproject.toml: parse error, Python detection degraded");
    }
  }

  const deps = collectDeps(toml);
  if (rawReqs !== null) {
    for (const line of rawReqs.split(/\r?\n/)) {
      const clean = line.trim();
      if (!clean || clean.startsWith("#") || clean.startsWith("-")) continue;
      const name = depName(clean);
      if (!deps.has(name)) deps.set(name, null);
    }
  }

  // Package manager / runner prefix.
  let packageManager: Fact<string> | null = null;
  let prefix = "";
  if (index.has("uv.lock")) {
    packageManager = { value: "uv", provenance: "detected", source: "uv.lock" };
    prefix = "uv run ";
  } else if (index.has("poetry.lock") || get(toml, "tool", "poetry") !== undefined) {
    packageManager = { value: "poetry", provenance: "detected", source: index.has("poetry.lock") ? "poetry.lock" : "pyproject.toml#tool.poetry" };
    prefix = "poetry run ";
  } else if (rawReqs !== null) {
    packageManager = { value: "pip", provenance: "detected", source: "requirements.txt" };
  } else if (get(toml, "build-system") !== undefined && !index.has("pdm.lock")) {
    packageManager = { value: "pip", provenance: "inferred", source: "heuristic:pyproject-build-system" };
  }

  const pytest = pytestEvidence(index, toml, deps);
  const frameworks: Fact<string>[] = [];
  for (const name of PY_FRAMEWORKS) {
    if (deps.has(name)) frameworks.push(framework(name, deps.get(name), `pyproject.toml#${name}`));
  }
  // Django suites run through manage.py, not bare unittest.
  const unittest = pytest || deps.has("django") ? null : unittestCommand(index);
  if (unittest) frameworks.push({ value: "unittest", provenance: "inferred", source: "heuristic:unittest-import" });
  if (pytest && !deps.has("pytest")) frameworks.push({ value: "pytest", ...pytest });

  const requiresPython =
    get(toml, "project", "requires-python") ?? get(toml, "tool", "poetry", "dependencies", "python");
  const runtime: Fact<string> | null =
    typeof requiresPython === "string"
      ? { value: `python${requiresPython}`, provenance: "detected", source: "pyproject.toml#requires-python" }
      : { value: "python", provenance: "inferred", source: "heuristic:pyproject-present" };

  const commands: CatalogCommand[] = [];
  if (packageManager) {
    const install: Record<string, string> = {
      uv: "uv sync",
      poetry: "poetry install",
      pip: rawReqs !== null ? "pip install -r requirements.txt" : editableInstall(toml),
    };
    const cmd = install[packageManager.value];
    if (cmd) commands.push({ kind: "install", command: cmd, provenance: packageManager.provenance, source: packageManager.source });
  }
  if (pytest) {
    commands.push({ kind: "test", command: `${prefix}pytest`, ...pytest });
    commands.push({ kind: "test-file", command: `${prefix}pytest {file}`, provenance: "inferred", source: "heuristic:pytest-file-arg" });
  }
  if (unittest) {
    const source = "heuristic:unittest-import";
    if (unittest.full) commands.push({ kind: "test", command: `${prefix}${unittest.full}`, provenance: "inferred", source });
    commands.push({ kind: "test-file", command: `${prefix}python -m unittest {file}`, provenance: "inferred", source });
  }
  if (deps.has("ruff")) {
    commands.push({ kind: "lint", command: `${prefix}ruff check .`, provenance: "inferred", source: "heuristic:ruff-dep" });
    commands.push({ kind: "format", command: `${prefix}ruff format .`, provenance: "inferred", source: "heuristic:ruff-dep" });
  }
  if (deps.has("mypy")) {
    commands.push({ kind: "typecheck", command: `${prefix}mypy .`, provenance: "inferred", source: "heuristic:mypy-dep" });
  }
  if (deps.has("django") && index.has("manage.py")) {
    commands.push({ kind: "dev", command: `${prefix}python manage.py runserver`, provenance: "inferred", source: "heuristic:django-manage.py" });
    commands.push({ kind: "migrate", command: `${prefix}python manage.py migrate`, provenance: "inferred", source: "heuristic:django-manage.py" });
  }

  return { frameworks, packageManager, runtime, monorepo: null, commands };
}
