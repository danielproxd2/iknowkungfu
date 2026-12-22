import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished } from "vitest";

export function fixture(name: string): string {
  return path.resolve(fileURLToPath(import.meta.url), "../../../../fixtures", name);
}

/** Throwaway folder with the given files, removed when the current test ends. */
export function tempRepo(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "kf-core-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), content);
  }
  return root;
}

export function gitIn(root: string, ...args: string[]): void {
  execFileSync("git", ["-C", root, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { stdio: "ignore" });
}
