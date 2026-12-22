/**
 * Paths the harness is allowed to write — and therefore excludes from the
 * staleness hash (harness output must never make the harness look stale).
 * Single source of truth for both the write allowlist and hash exclusion.
 */
const MANAGED_FILES = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  ".github/copilot-instructions.md",
  ".cursor/rules/iknowkungfu.mdc",
]);

// `.codex/skills/` is the pre-1.1.1 location: still ours, so it can be cleaned up and never looks like user input.
const MANAGED_PREFIXES = [".iknowkungfu/", ".agents/skills/iknowkungfu/", ".codex/skills/iknowkungfu/"];

export function isManagedPath(rel: string): boolean {
  return MANAGED_FILES.has(rel) || MANAGED_PREFIXES.some((p) => rel.startsWith(p));
}
