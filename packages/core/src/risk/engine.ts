import {
  SCHEMA_VERSION,
  type HarnessConfig,
  type ProjectMap,
  type RiskArea,
  type RiskFinding,
  type RiskReport,
} from "@iknowkungfu/schemas";
import { pathInArea } from "../artifacts/context";
import { classifyRole } from "../graph/roles";
import { nameMatchesSource } from "../graph/testmap";
import type { ParsedDiffFile } from "../git";
import { effectiveRiskAreas } from "./areas";

export interface RiskContext {
  map: ProjectMap;
  config: HarnessConfig;
}

interface RuleInput extends RiskContext {
  files: ParsedDiffFile[];
  areas: RiskArea[];
  contentRulesActive: boolean;
}

type Rule = (input: RuleInput) => RiskFinding[];

const HUGE_DIFF_LINES = 5000;

function isTestPath(path: string): boolean {
  return classifyRole(path).value === "test";
}

const riskAreaRule: Rule = ({ files, areas }) => {
  const findings: RiskFinding[] = [];
  for (const file of files) {
    // A move touches both ends: taking a file out of an area counts as editing it.
    const { path, oldPath } = file;
    for (const area of areas.filter((a) => pathInArea(path, a) || (oldPath !== null && pathInArea(oldPath, a)))) {
      const existed = file.status !== "added" && pathInArea(oldPath ?? path, area);
      const neverEdit = existed && area.rules.some((r) => r.kind === "never-edit");
      const blocks = area.provenance === "user" && neverEdit;
      findings.push({
        severity: blocks ? "blocker" : "warning",
        rule: neverEdit ? "never-edit" : "risk-area",
        file: file.path,
        message: `Touches risk area '${area.id}' (${area.reason})${neverEdit ? " — marked never-edit" : ""}`,
        suggestion: neverEdit
          ? "Revert this file; create a new file instead of editing generated/append-only content."
          : `Confirm the area rule was followed and flag '${area.id}' explicitly in your report.`,
      });
    }
  }
  return findings;
};

/** `tests-first` and `max-files-per-change`; like every area rule, only user-declared areas block. */
const areaLimitsRule: Rule = ({ files, areas, map }) => {
  const findings: RiskFinding[] = [];
  const nodes = new Map(map.files.map((f) => [f.path, f]));
  const changedTests = files.filter((f) => isTestPath(f.path) && f.status !== "deleted").map((f) => f.path);
  for (const area of areas) {
    const severity = area.provenance === "user" ? ("blocker" as const) : ("warning" as const);
    const touched = files.filter((f) => pathInArea(f.path, area) || (f.oldPath !== null && pathInArea(f.oldPath, area)));
    const sources = touched.map((f) => f.path).filter((p) => !isTestPath(p));
    for (const rule of area.rules) {
      if (rule.kind === "max-files-per-change" && touched.length > rule.value) {
        findings.push({
          severity,
          rule: rule.kind,
          message: `${touched.length} files changed in risk area '${area.id}' (limit ${rule.value})`,
          suggestion: `Split the change so each part touches at most ${rule.value} file(s) of '${area.id}'.`,
        });
      }
      if (rule.kind !== "tests-first" || sources.length === 0) continue;
      const tested = changedTests.some(
        (t) =>
          !nodes.has(t) || // newer than the map, so what it covers is unknown
          pathInArea(t, area) ||
          sources.some((s) => nodes.get(s)?.tests.includes(t) || nameMatchesSource(t, s)),
      );
      if (!tested) {
        findings.push({
          severity,
          rule: rule.kind,
          file: sources[0],
          message: `Risk area '${area.id}' changed without a change to its tests`,
          suggestion: "Write or extend a test for this change and stage it together with the source.",
        });
      }
    }
  }
  return findings;
};

const testIntegrityRule: Rule = ({ files, contentRulesActive }) => {
  const findings: RiskFinding[] = [];
  for (const file of files) {
    const renamedAway = file.oldPath !== null && isTestPath(file.oldPath) && !isTestPath(file.path);
    if (!isTestPath(file.path) && !renamedAway) continue;
    if (file.status === "deleted" || renamedAway) {
      findings.push({
        severity: "blocker",
        rule: "test-deleted",
        file: file.path,
        message: renamedAway ? `Test file renamed so it no longer runs (was ${file.oldPath})` : "Test file deleted",
        suggestion: "Restore it and fix the source instead — or justify the deletion explicitly in your report.",
      });
    } else if (contentRulesActive && file.addedLines.some((l) => /\.(skip|only)\(|\bxit\(|\bxdescribe\(|pytest\.mark\.skip/.test(l))) {
      findings.push({
        severity: "warning",
        rule: "test-skipped",
        file: file.path,
        message: "Added .skip/.only/skip-mark to a test",
        suggestion: "Remove the skip before finishing; a skipped test is a deleted test with better manners.",
      });
    }
  }
  return findings;
};

const diffSizeRule: Rule = ({ files, config }) => {
  const insertions = files.reduce((n, f) => n + f.insertions, 0);
  const deletions = files.reduce((n, f) => n + f.deletions, 0);
  const lines = insertions + deletions;
  const l = config.diffLimits;
  if (files.length > l.blockFiles || lines > l.blockLines) {
    return [
      {
        severity: "blocker",
        rule: "diff-size",
        message: `Diff too large: ${files.length} files, ${lines} lines (block at >${l.blockFiles} files or >${l.blockLines} lines)`,
        suggestion: "Split into smaller PRs (MCP plan_small_pr) unless the task explicitly asked for a large refactor.",
      },
    ];
  }
  if (files.length > l.warnFiles || lines > l.warnLines) {
    return [
      {
        severity: "warning",
        rule: "diff-size",
        message: `Large diff: ${files.length} files, ${lines} lines (warn at >${l.warnFiles} files or >${l.warnLines} lines)`,
        suggestion: "Consider splitting; reviewers lose accuracy past ~200 changed lines.",
      },
    ];
  }
  return [];
};

const lockfileRule: Rule = ({ files }) => {
  const LOCK_TO_MANIFEST: Record<string, string[]> = {
    "pnpm-lock.yaml": ["package.json"],
    "package-lock.json": ["package.json"],
    "yarn.lock": ["package.json"],
    "bun.lock": ["package.json"],
    "poetry.lock": ["pyproject.toml"],
    "uv.lock": ["pyproject.toml"],
  };
  const changed = new Set(files.map((f) => f.path));
  const findings: RiskFinding[] = [];
  for (const [lock, manifests] of Object.entries(LOCK_TO_MANIFEST)) {
    if (changed.has(lock) && !manifests.some((m) => changed.has(m))) {
      findings.push({
        severity: "warning",
        rule: "lockfile-churn",
        file: lock,
        message: `${lock} changed without ${manifests[0]}`,
        suggestion: "Regenerate the lockfile from a clean state — incidental lockfile churn hides supply-chain drift.",
      });
    }
  }
  return findings;
};

const generatedPathRule: Rule = ({ files, map }) => {
  const roles = new Map(map.files.map((f) => [f.path, f.role.value]));
  const findings: RiskFinding[] = [];
  for (const file of files) {
    const role = roles.get(file.path);
    if ((role === "migration" || role === "generated") && file.status !== "added") {
      findings.push({
        severity: "warning",
        rule: "generated-edited",
        file: file.path,
        message: `Edited a ${role} file (these are append-only/generated ⚠ inferred)`,
        suggestion: "Create a new migration / regenerate instead of editing history.",
      });
    }
  }
  return findings;
};

const debugStatementRule: Rule = ({ files, contentRulesActive }) => {
  if (!contentRulesActive) return [];
  const findings: RiskFinding[] = [];
  for (const file of files) {
    if (isTestPath(file.path)) continue;
    const isJs = /\.[cm]?[jt]sx?$/.test(file.path);
    const isPy = file.path.endsWith(".py");
    if (!isJs && !isPy) continue;
    if (file.addedLines.some((l) => (isJs && /\bconsole\.log\(|\bdebugger\b/.test(l)) || (isPy && /^\s*print\(/.test(l)))) {
      findings.push({
        severity: "warning",
        rule: "debug-statement",
        file: file.path,
        message: "Added a debug statement (console.log/debugger/print)",
        suggestion: "Remove it or replace it with the project's logger.",
      });
    }
    if (file.addedLines.some((l) => /\b(TODO|FIXME)\b/.test(l))) {
      findings.push({
        severity: "info",
        rule: "todo-added",
        file: file.path,
        message: "Added a TODO/FIXME",
        suggestion: "Mention it in your report so it doesn't silently rot.",
      });
    }
  }
  return findings;
};

const renameEditRule: Rule = ({ files }) => {
  return files
    .filter((f) => f.status === "renamed" && f.insertions + f.deletions > 10)
    .map((f) => ({
      severity: "warning" as const,
      rule: "rename-plus-edit",
      file: f.path,
      message: `Renamed AND edited (${f.insertions + f.deletions} lines) in one change`,
      suggestion: "Split: rename in one commit, edit in the next — otherwise the diff is unreviewable.",
    }));
};

const RULES: Rule[] = [riskAreaRule, areaLimitsRule, testIntegrityRule, diffSizeRule, lockfileRule, generatedPathRule, debugStatementRule, renameEditRule];
const SEVERITY_ORDER = { blocker: 0, warning: 1, info: 2 } as const;

export function riskCheck(files: ParsedDiffFile[], range: string, ctx: RiskContext): RiskReport {
  const totalLines = files.reduce((n, f) => n + f.insertions + f.deletions, 0);
  const contentRulesActive = totalLines <= HUGE_DIFF_LINES;
  const input: RuleInput = { ...ctx, files, areas: effectiveRiskAreas(ctx.config, ctx.map), contentRulesActive };

  const findings = RULES.flatMap((rule) => rule(input));
  if (!contentRulesActive) {
    findings.push({
      severity: "info",
      rule: "partial-analysis",
      message: `Diff exceeds ${HUGE_DIFF_LINES} lines — content rules skipped, path/size rules still applied`,
      suggestion: "Split the change; a diff this size cannot be meaningfully reviewed.",
    });
  }
  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);

  return {
    schemaVersion: SCHEMA_VERSION,
    range,
    summary: {
      files: files.length,
      insertions: files.reduce((n, f) => n + f.insertions, 0),
      deletions: files.reduce((n, f) => n + f.deletions, 0),
    },
    findings,
    verdict: findings.some((f) => f.severity === "blocker")
      ? "blocked"
      : findings.some((f) => f.severity === "warning")
        ? "warnings"
        : "clean",
  };
}
