import { execFileSync } from "node:child_process";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { readCommittedFile, repositoryRelative } from "./version-diff";

function repositoryPath(relativePath: string): string {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  return path.join(root, relativePath);
}

describe("repositoryRelative", () => {
  it("rejects a path that leaves the repository", () => {
    expect(repositoryRelative("/repo", "/repo/deck.slidepix.json")).toBe("deck.slidepix.json");
    expect(repositoryRelative("/repo", "/elsewhere/deck.slidepix.json")).toBeUndefined();
  });
});

describe("readCommittedFile", () => {
  it("reads a file that is already committed in this repository", async () => {
    const file = repositoryPath("package.json");
    const result = await readCommittedFile(file);
    expect(result.status).toBe("ok");
    if (result.status === "ok") expect(result.text).toContain("slidepix");
  });

  it("reports a file that Git has never committed", async () => {
    const result = await readCommittedFile(repositoryPath("this-file-is-not-in-git-slidepix.txt"));
    expect(result.status).toBe("untracked");
  });
});
