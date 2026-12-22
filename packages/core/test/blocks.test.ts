import { describe, expect, it } from "vitest";
import { BlockCorruptionError, mergeArtifact, removeBlock, repairArtifact, staleBlockIds, type GeneratedArtifact } from "@iknowkungfu/core";

const artifact = (content: string): GeneratedArtifact => ({
  id: "x",
  path: "AGENTS.md",
  blocks: [{ id: "x", inputs: content.length.toString(), content }],
  ownership: "managed-blocks",
  lineBudget: 30,
  warnings: [],
});
const mine = "# Mine\nNever touch prod.\n";

describe("managed blocks", () => {
  it("CRLF files (Windows checkout) merge without churn and stay CRLF", () => {
    const crlf = mergeArtifact(mine, artifact("a\nb")).replaceAll("\n", "\r\n");
    expect(staleBlockIds(crlf, artifact("a\nb"))).toEqual([]);
    expect(mergeArtifact(crlf, artifact("a\nb"))).toBe(crlf);
    const updated = mergeArtifact(crlf, artifact("a\nb\nc"));
    expect(updated.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    expect(updated).toContain("b\r\nc\r\n");
    expect(removeBlock("AGENTS.md", crlf, "x")).toBe(mine.replaceAll("\n", "\r\n"));
  });

  it("repairing broken markers keeps the user's text and drops the stray block", () => {
    const broken = mergeArtifact(mine, artifact("generated line")).replace("<!-- kungfu:end -->\n", "") + "Added below.\n";
    expect(() => mergeArtifact(broken, artifact("generated line"))).toThrow(BlockCorruptionError);
    const fixed = repairArtifact(broken, artifact("generated line"));
    expect(fixed).toContain("Never touch prod.");
    expect(fixed).toContain("Added below.");
    expect(fixed.match(/generated line/g)).toHaveLength(1);
    expect(mergeArtifact(fixed, artifact("generated line"))).toBe(fixed);
  });
});
