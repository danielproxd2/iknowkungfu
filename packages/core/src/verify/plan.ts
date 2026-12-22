import type { ProjectMap, RepoManifest } from "@iknowkungfu/schemas";
import { classifyRole } from "../graph/roles";
import { isManagedPath } from "../managed";
import { fillFile } from "./shell";

export type VerifyScope = "changed" | "full" | "baseline";

export interface VerifyPlan {
  scope: VerifyScope;
  changedFiles: string[];
  commands: string[];
  uncovered: string[];
  notes: string[];
}

const CODE_ROLES = new Set(["core-logic", "data-model", "route", "ui-component", "entrypoint"]);
const MAX_SCOPED_TESTS = 10;

export function planVerify(
  scope: VerifyScope,
  allChanged: string[],
  manifest: RepoManifest,
  map: ProjectMap,
  /** Whether a changed file is still on disk (deleted tests cannot be run). */
  exists: (file: string) => boolean = () => true,
): VerifyPlan {
  // Our own output (e.g. right after `refresh`) needs no tests.
  const changed = allChanged.filter((f) => !isManagedPath(f));
  const byKind = new Map(manifest.commands.commands.map((c) => [c.kind, c.command]));
  const commands: string[] = [];
  const notes: string[] = [];
  const cheap = manifest.commands.verifyOrder
    .filter((k) => k !== "test" && k !== "test-file")
    .map((k) => byKind.get(k))
    .filter((c): c is string => c !== undefined);

  if (scope !== "changed") {
    const full = byKind.get("test");
    return {
      scope,
      changedFiles: [],
      commands: [...cheap, ...(full ? [full] : [])],
      uncovered: [],
      notes: full ? [] : ["no test command in the catalog"],
    };
  }

  commands.push(...cheap);
  const nodes = new Map(map.files.map((f) => [f.path, f]));
  const coveringTests = new Set<string>();
  const uncovered: string[] = [];
  let needFull = changed.length === 0 ? false : undefined;

  for (const file of changed) {
    const node = nodes.get(file);
    const role = node?.role.value ?? classifyRole(file).value;
    // Unknown to the map (a file newer than the last scan) → be conservative.
    if (!node && /\.(json|yaml|yml|toml|lock)$/.test(file)) needFull = true;
    if (role === "test") {
      if (exists(file)) coveringTests.add(file);
      else needFull = true;
      continue;
    }
    if (!CODE_ROLES.has(role)) continue;
    if (role === "data-model" || !exists(file)) needFull = true;
    const tests = (node?.tests ?? []).filter(exists);
    if (tests.length === 0 && exists(file)) uncovered.push(file);
    for (const t of tests) coveringTests.add(t);
  }

  const testFile = byKind.get("test-file");
  const full = byKind.get("test");
  if (changed.length === 0) {
    notes.push("no changes detected — running cheap checks only");
  } else if (testFile && coveringTests.size > 0 && coveringTests.size <= MAX_SCOPED_TESTS) {
    for (const t of [...coveringTests].sort()) commands.push(fillFile(testFile, t));
    if (needFull || uncovered.length > 0) needFull = true;
  } else {
    needFull = true;
    if (coveringTests.size > MAX_SCOPED_TESTS) notes.push(`${coveringTests.size} covering tests — running the full suite instead`);
  }
  if (needFull && full) commands.push(full);
  else if (needFull && !full) notes.push("full suite needed but no test command in the catalog");

  return { scope, changedFiles: changed, commands: dedupe(commands), uncovered: uncovered.sort(), notes };
}

function dedupe(items: string[]): string[] {
  return [...new Set(items)];
}
