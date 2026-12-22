import { MANIFEST_PATH, MAP_PATH } from "@iknowkungfu/core";
import { parseManifest, parseMap, type ProjectMap, type RepoManifest } from "@iknowkungfu/schemas";
import { readRepoFile, writeManaged, type WriteResult } from "./write";

export function readManifest(root: string): RepoManifest | null {
  const raw = readRepoFile(root, MANIFEST_PATH);
  if (raw === null) return null;
  try {
    return parseManifest(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function readMap(root: string): ProjectMap | null {
  const raw = readRepoFile(root, MAP_PATH);
  if (raw === null) return null;
  try {
    return parseMap(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Skips the write when nothing agents rely on changed, preserving scannedAt (zero churn). */
export function writeManifest(
  root: string,
  manifest: RepoManifest,
  opts: { dryRun: boolean },
): WriteResult & { fresh: boolean } {
  const existing = readManifest(root);
  // Commands can also come from source files (e.g. `import unittest`), which inputsHash does not cover.
  const facts = (m: RepoManifest) => JSON.stringify([m.inputsHash, m.harnessVersion, m.commands]);
  if (existing && facts(existing) === facts(parseManifest(manifest))) {
    return { path: MANIFEST_PATH, action: "unchanged", fresh: false };
  }
  return { ...writeManaged(root, MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, opts), fresh: true };
}

export function writeMap(root: string, map: ProjectMap, opts: { dryRun: boolean }): WriteResult {
  return writeManaged(root, MAP_PATH, `${JSON.stringify(map, null, 2)}\n`, opts);
}
