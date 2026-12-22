import { execa, execaCommand } from "execa";
import {
  SCHEMA_VERSION,
  type CommandRunResult,
  type VerificationResult,
} from "@iknowkungfu/schemas";
import { parseFailures, tail } from "./parsers";
import type { VerifyPlan } from "./plan";

export interface RunVerifyOptions {
  timeoutMs?: number;
  /** Live output sink (stderr in the CLI); structured capture happens regardless. */
  onOutput?: (chunk: string) => void;
  now?: () => Date;
}

const DEFAULT_TIMEOUT_MS = 600_000;

/**
 * The tool itself is missing, as opposed to a failing suite that merely prints such a line.
 * Shells say so with 127; pnpm and cmd.exe exit 1, so there the output must be nothing but the error.
 */
function isMissingTool(exitCode: number | undefined, output: string): boolean {
  if (exitCode === undefined || exitCode === 127) return true;
  if (output.split("\n").filter((l) => l.trim() !== "").length > 15) return false;
  return /^(?:\S*\/)?(?:ba|z|da)?sh: .*not found$|ERR_PNPM\w*\] Command ".*" not found|is not recognized as an internal/m.test(output);
}

async function runOne(command: string, cwd: string, opts: RunVerifyOptions): Promise<CommandRunResult> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const win32 = process.platform === "win32";
  // execa's own timeout kills only the shell; the actual command is often a
  // grandchild that survives, keeps the stdio pipes open, and hangs the await
  // (observed on Linux and Windows). Kill the whole tree ourselves instead:
  // POSIX gets its own process group (detached) killed by -pid, Windows uses
  // taskkill /T.
  const subprocess = execaCommand(command, {
    cwd,
    shell: true,
    all: true,
    reject: false,
    detached: !win32,
    env: { FORCE_COLOR: "0" },
  });
  const killTree = () => {
    if (win32) {
      void execa("taskkill", ["/pid", String(subprocess.pid), "/t", "/f"], { reject: false });
    } else {
      try {
        process.kill(-(subprocess.pid as number), "SIGKILL");
      } catch {
        subprocess.kill("SIGKILL");
      }
    }
  };
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killTree();
  }, timeoutMs);
  // The command runs in its own process group, so stopping us would otherwise leave it running.
  const onSignal = (signal: NodeJS.Signals) => {
    killTree();
    process.kill(process.pid, signal);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  const result = await subprocess;
  clearTimeout(timer);
  process.off("SIGINT", onSignal);
  process.off("SIGTERM", onSignal);
  const output = result.all ?? "";
  if (opts.onOutput && output.length > 0) opts.onOutput(`${output}\n`);

  let status: CommandRunResult["status"];
  if (result.timedOut || timedOut) status = "timeout";
  else if (result.exitCode === 0) status = "pass";
  else status = isMissingTool(result.exitCode, output) ? "not-found" : "fail";

  return {
    command,
    status,
    exitCode: typeof result.exitCode === "number" ? result.exitCode : null,
    durationMs: Date.now() - started,
    failures: status === "fail" ? parseFailures(output) : [],
    outputTail: tail(output),
  };
}

export async function runVerify(root: string, plan: VerifyPlan, opts: RunVerifyOptions = {}): Promise<VerificationResult> {
  const startedAt = (opts.now?.() ?? new Date()).toISOString();
  const started = Date.now();
  const commands: CommandRunResult[] = [];
  for (const command of plan.commands) {
    if (opts.onOutput) opts.onOutput(`\n$ ${command}\n`);
    commands.push(await runOne(command, root, opts));
  }
  const anyBad = commands.some((c) => c.status === "fail" || c.status === "timeout");
  const anyMissing = commands.some((c) => c.status === "not-found" || c.status === "skipped");
  return {
    schemaVersion: SCHEMA_VERSION,
    scope: plan.scope,
    changedFiles: plan.changedFiles,
    commands,
    uncovered: plan.uncovered,
    verdict: anyBad ? "fail" : anyMissing ? "partial" : "pass",
    startedAt,
    totalDurationMs: Date.now() - started,
  };
}
