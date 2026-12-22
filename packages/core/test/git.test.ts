import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { changedFiles, parseDiff } from "@iknowkungfu/core";
import { gitIn, tempRepo } from "./util";

function committed(files: Record<string, string>): string {
  const root = tempRepo(files);
  gitIn(root, "init", "-q");
  gitIn(root, "add", "-A");
  gitIn(root, "commit", "-qm", "base");
  return root;
}

describe("parseDiff", () => {
  it.each([["diff.noprefix"], ["diff.mnemonicPrefix"]])("sees a deleted test when the user sets %s", async (key) => {
    const root = committed({ "tests/a.test.ts": "x\n" });
    gitIn(root, "config", key, "true");
    gitIn(root, "rm", "-q", "tests/a.test.ts");
    expect(await parseDiff(root, null)).toMatchObject([{ path: "tests/a.test.ts", status: "deleted", deletions: 1 }]);
  });

  it("handles spaces, accents and renames, and counts lines that look like headers", async () => {
    const body = "one\ntwo\nthree\nfour\nfive\n";
    const root = committed({ "tests/café one.test.ts": "x\n", "old name.ts": body, "q.sql": "-- note\n" });
    gitIn(root, "rm", "-q", "tests/café one.test.ts");
    gitIn(root, "mv", "old name.ts", "new name.ts");
    writeFileSync(path.join(root, "q.sql"), "++ x\n");
    gitIn(root, "add", "-A");
    const files = await parseDiff(root, null);
    expect(files).toHaveLength(3);
    expect(files).toContainEqual(expect.objectContaining({ path: "tests/café one.test.ts", status: "deleted" }));
    expect(files).toContainEqual(expect.objectContaining({ path: "new name.ts", oldPath: "old name.ts", status: "renamed" }));
    expect(files).toContainEqual(expect.objectContaining({ path: "q.sql", insertions: 1, deletions: 1 }));
  });

  it("refuses a range that is really a git option", async () => {
    const root = committed({ "a.ts": "x\n" });
    await expect(parseDiff(root, `--output=${path.join(root, "written")}`)).rejects.toThrow("Invalid git range");
    expect(existsSync(path.join(root, "written"))).toBe(false);
  });
});

describe("changedFiles", () => {
  it("lists files inside new folders, renames by new path, and unquoted names", async () => {
    const root = committed({ "a.ts": "one\ntwo\nthree\n", "gone.ts": "bye\n" });
    gitIn(root, "mv", "a.ts", "b.ts");
    rmSync(path.join(root, "gone.ts"));
    mkdirSync(path.join(root, "fresh"));
    writeFileSync(path.join(root, "fresh/niño x.ts"), "x\n");
    const files = await changedFiles(root);
    expect(files.map((f) => f.normalize("NFC"))).toEqual(["b.ts", "fresh/niño x.ts", "gone.ts"]);
  });
});
