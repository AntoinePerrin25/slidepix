import { describe, expect, it } from "vitest";
import { planBibliographyWrite } from "./bibliography-sync";

describe("bibliography file writes", () => {
  it("does not rewrite the file when the deck source is unchanged", () => {
    const plan = planBibliographyWrite({
      baseline: { source: "A", fileKey: "linked:refs.bib" },
      source: "A",
      fileKey: "linked:refs.bib",
      disk: "external edit",
      missing: false,
      importFailed: false
    });
    expect(plan.action).toBe("skip");
  });

  it("writes when the deck source changed and the file still matches the previous source", () => {
    const plan = planBibliographyWrite({
      baseline: { source: "A", fileKey: "linked:refs.bib" },
      source: "B",
      fileKey: "linked:refs.bib",
      disk: "A",
      missing: false,
      importFailed: false
    });
    expect(plan.action).toBe("write");
    expect(plan.baseline.source).toBe("B");
  });

  it("keeps a diverged file instead of overwriting it", () => {
    const plan = planBibliographyWrite({
      baseline: { source: "A", fileKey: "linked:refs.bib" },
      source: "B",
      fileKey: "linked:refs.bib",
      disk: "someone else",
      missing: false,
      importFailed: false
    });
    expect(plan.action).toBe("diverged");
    expect(plan.message).toMatch(/left the file unchanged/);
  });

  it("does not overwrite the file after a failed external import", () => {
    const plan = planBibliographyWrite({
      baseline: { source: "A", fileKey: "linked:refs.bib" },
      source: "A",
      fileKey: "linked:refs.bib",
      disk: "imported text",
      missing: false,
      importFailed: true
    });
    expect(plan.action).toBe("skip");
  });
});
