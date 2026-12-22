import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseManifest } from "@iknowkungfu/schemas";
import { scan } from "@iknowkungfu/core";
import { fixture } from "./util";

const manifest = parseManifest(await scan(fixture("fastapi-poetry"), { now: new Date(0) }));
const byKind = (kind: string) => manifest.commands.commands.find((c) => c.kind === kind);

describe("detect: fastapi-poetry fixture", () => {
  it("detects poetry and fastapi + pytest", () => {
    expect(manifest.stack.packageManager?.value).toBe("poetry");
    const values = manifest.stack.frameworks.map((f) => f.value);
    expect(values).toContain("fastapi@0.115.0");
    expect(values).toContain("pytest@8.3.0");
  });

  it("detects the python runtime requirement", () => {
    expect(manifest.stack.runtime?.value).toContain("3.12");
  });

  it("builds poetry-prefixed commands", () => {
    expect(byKind("install")?.command).toBe("poetry install");
    expect(byKind("test")).toMatchObject({ command: "poetry run pytest", provenance: "detected" });
    expect(byKind("test-file")).toMatchObject({ command: "poetry run pytest {file}", provenance: "inferred" });
    expect(byKind("lint")).toMatchObject({ command: "poetry run ruff check .", provenance: "inferred" });
    expect(byKind("typecheck")).toMatchObject({ command: "poetry run mypy .", provenance: "inferred" });
  });

  it("Python is the dominant language", () => {
    expect(manifest.stack.languages[0]?.value.name).toBe("Python");
  });
});

describe("detect: setuptools project that never declares pytest", () => {
  const scanTemp = async (files: Record<string, string>) => {
    const root = mkdtempSync(path.join(tmpdir(), "kf-py-"));
    try {
      for (const [name, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
        writeFileSync(path.join(root, name), content);
      }
      return (await scan(root, { now: new Date(0) })).commands.commands;
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  const BUILD = '[build-system]\nrequires = ["setuptools"]\n';

  it("infers install and pytest from the build system and test imports", async () => {
    const m = parseManifest(await scan(fixture("setuptools-undeclared"), { now: new Date(0) }));
    const kind = (k: string) => m.commands.commands.find((c) => c.kind === k);
    expect(kind("install")).toMatchObject({ command: "pip install -e .", provenance: "inferred" });
    expect(kind("test")).toMatchObject({ command: "pytest", provenance: "inferred", source: "heuristic:pytest-import" });
    expect(kind("test-file")?.command).toBe("pytest {file}");
    expect(m.stack.frameworks.map((f) => f.value)).toContain("pytest");
  });

  it("treats pytest config as a detected fact", async () => {
    const fromToml = await scanTemp({ "pyproject.toml": `${BUILD}[tool.pytest.ini_options]\ntestpaths = ["tests"]\n` });
    expect(fromToml.find((c) => c.kind === "test")).toMatchObject({ command: "pytest", provenance: "detected" });
    const fromIni = await scanTemp({ "pyproject.toml": BUILD, "pytest.ini": "[pytest]\n" });
    expect(fromIni.find((c) => c.kind === "test")).toMatchObject({ provenance: "detected", source: "pytest.ini" });
  });

  it("installs the extra that contains pytest", async () => {
    const commands = await scanTemp({
      "pyproject.toml": `${BUILD}[project]\nname = "x"\n[project.optional-dependencies]\ndocs = ["mkdocs"]\ndev = ["pytest>=8"]\n`,
    });
    expect(commands.find((c) => c.kind === "install")?.command).toBe('pip install -e ".[dev]"');
  });

  const UNIT = { "pyproject.toml": BUILD, "tests/test_x.py": "import unittest\n" };
  const cmd = (commands: Awaited<ReturnType<typeof scanTemp>>, kind: string) => commands.find((c) => c.kind === kind)?.command;

  it("infers unittest commands from test imports", async () => {
    const flat = await scanTemp(UNIT);
    expect(cmd(flat, "test")).toBe("python -m unittest discover -s tests");
    expect(cmd(flat, "test-file")).toBe("python -m unittest {file}");
    const pkg = await scanTemp({ ...UNIT, "tests/__init__.py": "" });
    expect(cmd(pkg, "test")).toBe("python -m unittest discover -s tests -t .");
    const root = await scanTemp({ "pyproject.toml": BUILD, "test_x.py": "import unittest\n" });
    expect(cmd(root, "test")).toBe("python -m unittest discover");
  });

  it("omits the full unittest command when discover would silently miss files", async () => {
    const commands = await scanTemp({ ...UNIT, "tests/unit/test_y.py": "import unittest\n" });
    expect(cmd(commands, "test")).toBeUndefined();
    expect(cmd(commands, "test-file")).toBe("python -m unittest {file}");
  });

  it("prefers pytest over unittest when a suite uses both", async () => {
    const commands = await scanTemp({ ...UNIT, "tests/test_y.py": "import pytest\n" });
    expect(cmd(commands, "test")).toBe("pytest");
  });

  it("lets a detected Makefile target beat an inferred command", async () => {
    const commands = await scanTemp({ ...UNIT, Makefile: "test:\n\t./run-tests\n" });
    expect(cmd(commands, "test")).toBe("make test");
  });
});
