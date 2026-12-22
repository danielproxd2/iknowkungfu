import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { fixture, runCli } from "./util";

function tempRepo(): { repo: string; outside: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "kf-safety-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, "repo");
  cpSync(fixture("exec-node"), repo, { recursive: true });
  return { repo, outside: path.join(dir, "outside.md") };
}

describe("user files are safe", () => {
  it("refresh --force on broken markers keeps the user's own AGENTS.md text", async () => {
    const { repo } = tempRepo();
    const agents = path.join(repo, "AGENTS.md");
    writeFileSync(agents, "# Mine\nNever touch prod.\n");
    await runCli(["init", "--yes", "--cwd", repo]);
    writeFileSync(agents, readFileSync(agents, "utf8").replace("<!-- kungfu:end -->", ""));

    expect((await runCli(["refresh", "--cwd", repo])).code).toBe(1);
    expect((await runCli(["refresh", "--force", "--cwd", repo])).code).toBe(0);
    expect(readFileSync(agents, "utf8")).toContain("Never touch prod.");
    expect((await runCli(["audit", "--cwd", repo])).stdout).toContain("audit: OK");
  });

  it.skipIf(process.platform === "win32")("never writes through a link that leaves the repo", async () => {
    const { repo, outside } = tempRepo();
    writeFileSync(outside, "private\n");
    symlinkSync(outside, path.join(repo, "AGENTS.md"));
    const res = await runCli(["init", "--yes", "--cwd", repo]);
    expect(res.code).toBe(2);
    expect(res.stderr).toContain("outside this repo");
    expect(readFileSync(outside, "utf8")).toBe("private\n");
  });

  it.skipIf(process.platform === "win32")("CLAUDE.md linked to AGENTS.md does not import itself", async () => {
    const { repo } = tempRepo();
    writeFileSync(path.join(repo, "AGENTS.md"), "# Mine\n");
    symlinkSync("AGENTS.md", path.join(repo, "CLAUDE.md"));
    await runCli(["init", "--yes", "--cwd", repo]);
    expect(readFileSync(path.join(repo, "AGENTS.md"), "utf8")).not.toContain("@AGENTS.md");
    expect((await runCli(["audit", "--cwd", repo])).stdout).toContain("audit: OK");
  });
});
