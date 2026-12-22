# Changelog

## 1.1.1 — 2026-12-22

- **Fix (Python):** projects that use pytest without declaring it now get test commands. pytest is picked up from `[tool.pytest]` or `pytest.ini` (detected), or from test files that import it (inferred).
- **Fix (Python):** a `pyproject.toml` with a build system but no lockfile or `requirements.txt` now gets an install command: `pip install -e .`, with the extra that contains pytest when there is one (inferred).
- **Fix (Python):** `unittest` suites now get test commands (inferred). The full-suite command is left out when `unittest discover` would silently skip files.
- **Fix (Codex):** the Codex skill is now written to `.agents/skills/iknowkungfu/`, where Codex looks for repo skills. `refresh` and `adapt` remove the old generated copy in `.codex/skills/iknowkungfu/`.
- **Fix:** a command detected from a Makefile or justfile now beats one that was only inferred, for example `make test` over a guessed `pytest`.
- **Fix:** the npm package now includes the README and license.
- **Security:** changed file names are quoted before they reach the shell. A crafted test file name could run commands during `verify`.
- **Security:** nothing is written through a link that points outside the repo, and `risk --range` no longer accepts git options.
- **Fix:** `refresh --force` keeps your own text when it repairs broken markers in `AGENTS.md`, `CLAUDE.md` or `copilot-instructions.md`. It used to replace the whole file.
- **Fix (Windows):** files checked out with CRLF line endings are no longer reported as corrupted.
- **Fix (`risk`):** deleted tests and protected files are caught whatever your git diff settings, with accents or spaces in names, and when a file is moved.
- **Fix (`risk`):** `tests-first` and `max-files-per-change` now block, as documented, and risk-area paths accept real globs such as `**/*.sql`. Both were silently ignored.
- **Fix (`verify`):** new files in new folders are seen, deleted tests are not run, output containing "command not found" is not mistaken for a missing tool, and stopping `verify` also stops the tests.
- **Fix (import map):** follows the default Next.js `tsconfig.json` aliases, `./x.js` imports of TypeScript files, CommonJS `require`, and Python `src/` layouts and submodule imports.
- **Fix (commands):** `lint-fix` works with npm, single-file runs work with Jest and route folders like `(shop)`, and the `npm init` placeholder is no longer listed as a test command.
- **Fix:** `CLAUDE.md` linked to `AGENTS.md` no longer gets an import of itself.

## 1.1.0 — 2026-07-07

**Renamed: `repo-harness-cli` → `iknowkungfu`.** Same tool, better name — it downloads knowledge of your repo straight into your agent's head.

- npm package: `iknowkungfu` (install `repo-harness-cli` is deprecated with a pointer here)
- Commands: `iknowkungfu` with short alias `kungfu` (previously `repo-harness` / `rh`)
- Harness directory: `.iknowkungfu/` (previously `.repo-harness/`)
- Marker blocks: `<!-- kungfu:begin -->` / `<!-- kungfu:end -->` (previously `rh:`)
- MCP server name: `iknowkungfu`
- Repo: https://github.com/danielproxd2/iknowkungfu (old URL redirects)

If you ran the old version: delete `.repo-harness/` and the old shims, then `npx iknowkungfu init`.

## 1.0.1 — 2026-07-07 (as `repo-harness-cli`)

- **Fix:** `verify` now kills the entire process tree when a command hits its timeout. Previously only the wrapping shell was killed, so on Linux and Windows a hung command survived, held the output pipes, and `verify` hung with it (macOS was unaffected). POSIX commands now run in their own process group and the group gets SIGKILL; Windows uses `taskkill /T /F`.
- CI: monorepo dev loop tested on Node 22/24 (pnpm 11 requires ≥ 22.13); the published CLI's Node 20 support is covered by a dedicated packed-tarball smoke job.

## 1.0.0 — 2026-07-07 (as `repo-harness-cli`)

First public release, published to npm as **`repo-harness-cli`** (the name `repo-harness` was already taken on the registry). Installed commands at the time: `repo-harness` and `rh`.

Everything below is relative to nothing — this is the initial release. Highlights:

- **`init`** — scan the repo (deterministic, gitignore-aware), detect stack/tooling, build the import graph, and generate `.repo-harness/` artifacts: `manifest.json`, `map.json`, and six docs (`PROJECT_CONTEXT`, `AGENT_RUNBOOK`, `TEST_ORACLE`, `DEBUGGING_PLAYBOOKS`, `REFACTOR_GUARDRAILS`, `PROMPTS`), each under a hard line budget.
- **Adapters** — thin shims for every major agent client from one source of truth: `AGENTS.md`, `CLAUDE.md`, Codex skills, Cursor rules, Copilot instructions.
- **`verify [--changed]`** — map uncommitted changes through the import graph to the covering tests; run exactly the right commands, cheap checks first; structured pass/fail plus an `uncovered` honesty channel.
- **`risk [--staged]`** — deterministic pre-commit gate: risk-area paths, deleted tests, oversized diffs, lockfile churn, debug statements; every finding carries a literal next action.
- **`refresh [--check]`** — re-scan and rewrite only stale marker blocks; user edits outside blocks are never touched; `--check` makes staleness a CI failure.
- **`audit`** — harness health: staleness, artifact integrity, doc coverage.
- **`mcp`** — stdio MCP server exposing `repo_map`, `explain_file`, `find_tests_for_change`, `plan_small_pr`, `risk_check_diff`, `verify_change`, `refresh_context`, and more.
- **Stacks:** TypeScript/JavaScript (npm/pnpm/yarn/bun; Next.js, Vite, Express/Fastify/Hono; vitest/jest/playwright) and Python (pyproject/requirements; Django, FastAPI, Flask; pytest); other stacks degrade gracefully.
- **Guarantees (test-enforced):** deterministic scans (scan twice → identical bytes), writes allow-listed to harness paths inside marked blocks, generated docs stay within line budgets, user text survives `refresh`, zero native dependencies, works with zero API keys.

### 0.1.0 (unpublished)

Internal milestone: the same feature set, tagged before the npm rename and release hardening. Never published to a registry.
