import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { HarnessError, isManagedPath } from "@iknowkungfu/core";

export interface WriteResult {
  path: string;
  action: "written" | "unchanged" | "dry-run";
}

/** A link in the repo (AGENTS.md → ~/.zshrc) must not turn a managed path into a write somewhere else. */
function assertInsideRepo(root: string, rel: string): void {
  let probe = path.join(root, ...rel.split("/"));
  let real: string | null = null;
  while (real === null) {
    try {
      real = realpathSync(probe);
    } catch {
      if (lstatSync(probe, { throwIfNoEntry: false })?.isSymbolicLink()) break; // dangling link: target unknown
      probe = path.dirname(probe);
    }
  }
  const fromRoot = real === null ? ".." : path.relative(realpathSync(root), real);
  if (fromRoot === ".." || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot)) {
    throw new HarnessError(
      "usage",
      `${rel} goes through a link that points outside this repo; nothing was written there.`,
      "Replace the link with a real file, or leave that client out (`--clients`, or `clients` in .iknowkungfu/config.json).",
    );
  }
}

/**
 * The ONLY function in the CLI allowed to write into the user's repo.
 * Refuses anything outside the managed-path allowlist; skips identical
 * content (zero-churn guarantee); honors --dry-run.
 */
export function writeManaged(root: string, rel: string, content: string, opts: { dryRun: boolean }): WriteResult {
  if (!isManagedPath(rel)) {
    throw new Error(`internal: attempted write outside managed paths: ${rel}`);
  }
  const abs = path.join(root, ...rel.split("/"));
  let existing: string | null = null;
  try {
    existing = readFileSync(abs, "utf8");
  } catch {
    existing = null;
  }
  // A Windows checkout may have turned our LF into CRLF; that alone is not a change.
  if (existing?.replaceAll("\r\n", "\n") === content.replaceAll("\r\n", "\n")) return { path: rel, action: "unchanged" };
  assertInsideRepo(root, rel);
  if (opts.dryRun) return { path: rel, action: "dry-run" };
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
  return { path: rel, action: "written" };
}

export function deleteManaged(root: string, rel: string, opts: { dryRun: boolean }): WriteResult {
  if (!isManagedPath(rel)) {
    throw new Error(`internal: attempted delete outside managed paths: ${rel}`);
  }
  if (opts.dryRun) return { path: rel, action: "dry-run" };
  assertInsideRepo(root, path.posix.dirname(rel)); // rm removes a link itself, never its target
  rmSync(path.join(root, ...rel.split("/")), { force: true });
  return { path: rel, action: "written" };
}

export function readRepoFile(root: string, rel: string): string | null {
  try {
    return readFileSync(path.join(root, ...rel.split("/")), "utf8");
  } catch {
    return null;
  }
}
