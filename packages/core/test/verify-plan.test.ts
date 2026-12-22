import { describe, expect, it } from "vitest";
import { buildMap, planVerify, runVerify, scan } from "@iknowkungfu/core";
import { fixture, tempRepo } from "./util";

const root = fixture("nextjs-pnpm");
const manifest = await scan(root, { now: new Date(0) });
const map = await buildMap(root, manifest);

describe("planVerify", () => {
  it("baseline/full: cheap checks then the full suite", () => {
    const plan = planVerify("baseline", [], manifest, map);
    expect(plan.commands).toEqual(["pnpm typecheck", "pnpm lint", "pnpm test"]);
  });

  it("changed file with a covering test → scoped test-file run, no full suite", () => {
    const plan = planVerify("changed", ["src/lib/cart.ts"], manifest, map);
    expect(plan.commands).toEqual(["pnpm typecheck", "pnpm lint", "pnpm test tests/lib/cart.test.ts"]);
    expect(plan.uncovered).toEqual([]);
  });

  it("uncovered change → scoped tests plus full suite, and the file is reported", () => {
    const plan = planVerify("changed", ["src/lib/payments/stripe.ts"], manifest, map);
    expect(plan.uncovered).toEqual(["src/lib/payments/stripe.ts"]);
    expect(plan.commands).toContain("pnpm test");
  });

  it("data-model change → full suite", () => {
    const plan = planVerify("changed", ["src/db/schema.ts"], manifest, map);
    expect(plan.commands).toContain("pnpm test");
  });

  it("dependency manifest change → full suite", () => {
    const plan = planVerify("changed", ["package.json"], manifest, map);
    expect(plan.commands).toContain("pnpm test");
  });

  it("empty changeset → cheap checks only, with a note", () => {
    const plan = planVerify("changed", [], manifest, map);
    expect(plan.commands).toEqual(["pnpm typecheck", "pnpm lint"]);
    expect(plan.notes[0]).toContain("no changes");
  });

  it("deleted test → full suite instead of running a missing file", () => {
    const plan = planVerify("changed", ["tests/lib/cart.test.ts"], manifest, map, () => false);
    expect(plan.commands).toEqual(["pnpm typecheck", "pnpm lint", "pnpm test"]);
  });

  it("source file newer than the map → reported as uncovered, full suite", () => {
    const plan = planVerify("changed", ["src/lib/cart.ts", "src/lib/brand-new.ts"], manifest, map);
    expect(plan.uncovered).toEqual(["src/lib/brand-new.ts"]);
    expect(plan.commands).toContain("pnpm test");
  });

  it("our own output is not a change", () => {
    expect(planVerify("changed", [".iknowkungfu/map.json", "AGENTS.md"], manifest, map).notes[0]).toContain("no changes");
  });

  it.skipIf(process.platform === "win32")("quotes file names so the shell cannot run them", () => {
    const plan = planVerify("changed", ["tests/$(touch x).test.ts", "tests/(shop)/it's.test.ts"], manifest, map);
    expect(plan.commands).toContain("pnpm test 'tests/$(touch x).test.ts'");
    expect(plan.commands).toContain(`pnpm test 'tests/(shop)/it'\\''s.test.ts'`);
  });
});

describe("runVerify", () => {
  const run = async (script: string) => {
    const root = tempRepo({ "t.cjs": script });
    const plan = { scope: "full" as const, changedFiles: [], commands: ["node t.cjs"], uncovered: [], notes: [] };
    return (await runVerify(root, plan)).commands[0]?.status;
  };

  it("does not mistake test output for a missing tool", async () => {
    const line = 'console.log("sh: foo: command not found");';
    expect(await run(line)).toBe("pass");
    expect(await run(`for (let i = 0; i < 30; i++) ${line} process.exit(1);`)).toBe("fail");
  });
});
