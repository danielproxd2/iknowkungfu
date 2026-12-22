import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { HarnessError } from "./errors";

const pexec = promisify(execFile);

export function requireGitRepo(root: string): void {
  if (!existsSync(path.join(root, ".git"))) {
    throw new HarnessError("env", "Not a git repository (this feature needs a diff).", "Run `git init` first.");
  }
}

async function git(root: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await pexec("git", ["-C", root, ...args], { maxBuffer: 32 * 1024 * 1024 });
    return stdout;
  } catch (err) {
    const msg = err instanceof Error ? err.message.split("\n")[0] : String(err);
    throw new HarnessError("env", `git ${args.find((a) => /^[a-z]+$/.test(a))} failed: ${msg}`, "Check that git works in this repo.");
  }
}

/** Staged + unstaged + untracked paths (posix), renames resolved to the new path. */
export async function changedFiles(root: string): Promise<string[]> {
  requireGitRepo(root);
  // -z: paths come unquoted; -uall: files inside a new folder are listed one by one.
  const entries = (await git(root, ["status", "--porcelain", "-z", "--untracked-files=all"])).split("\0");
  const files = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry === "") continue;
    files.add(entry.slice(3));
    if (/[RC]/.test(entry.slice(0, 2))) i += 1; // the next field is the old path
  }
  return [...files].sort();
}

export interface ParsedDiffFile {
  path: string;
  oldPath: string | null;
  insertions: number;
  deletions: number;
  status: "added" | "modified" | "deleted" | "renamed";
  /** Added line contents ("+" lines), for content rules; capped. */
  addedLines: string[];
}

const MAX_ADDED_LINES_PER_FILE = 2000;

const ESCAPES: Record<string, string> = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };

/** Undo git's C-style quoting of paths that contain quotes, backslashes or control characters. */
function unquote(p: string): string {
  if (!p.startsWith('"')) return p;
  return p
    .slice(1, -1)
    .replace(/\\([0-7]{3}|.)/g, (_, e: string) => (e.length === 3 ? String.fromCharCode(parseInt(e, 8)) : (ESCAPES[e] ?? e)));
}

/** "a/<path> b/<path>" → path. Both halves match unless renamed, and then the rename lines that follow correct it. */
function headerPath(rest: string): string {
  const half = (rest.length - 1) / 2;
  const right = rest.slice(half + 1);
  if (Number.isInteger(half) && unquote(rest.slice(0, half)).slice(2) === unquote(right).slice(2)) return unquote(right).slice(2);
  return unquote(rest.match(/ ("b\/.*"|b\/.*)$/)?.[1] ?? rest).replace(/^b\//, "");
}

/** Parse `git diff` for staged changes or an explicit range. */
export async function parseDiff(root: string, range: string | null): Promise<ParsedDiffFile[]> {
  requireGitRepo(root);
  if (range?.startsWith("-")) {
    throw new HarnessError("usage", `Invalid git range: ${range}`, "Pass a range such as main..HEAD.");
  }
  // Pin the output format: user git config (noprefix, mnemonicPrefix, external diff tools) must not change what we parse.
  const format = ["--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "-M"];
  const out = await git(root, ["-c", "core.quotePath=false", "diff", ...format, range ?? "--cached", "--"]);
  const files: ParsedDiffFile[] = [];
  let current: ParsedDiffFile | null = null;
  let inHunk = false;
  for (const line of out.split("\n")) {
    if (line.startsWith("diff --git ")) {
      current = {
        path: headerPath(line.slice("diff --git ".length)),
        oldPath: null,
        insertions: 0,
        deletions: 0,
        status: "modified",
        addedLines: [],
      };
      files.push(current);
      inHunk = false;
      continue;
    }
    if (!current) continue;
    if (line.startsWith("@@")) inHunk = true;
    else if (!inHunk) {
      if (line.startsWith("new file mode")) current.status = "added";
      else if (line.startsWith("deleted file mode")) current.status = "deleted";
      else if (line.startsWith("rename from ")) {
        current.status = "renamed";
        current.oldPath = unquote(line.slice("rename from ".length));
      } else if (line.startsWith("rename to ")) current.path = unquote(line.slice("rename to ".length));
    } else if (line.startsWith("+")) {
      current.insertions += 1;
      if (current.addedLines.length < MAX_ADDED_LINES_PER_FILE) current.addedLines.push(line.slice(1));
    } else if (line.startsWith("-")) current.deletions += 1;
  }
  return files;
}
