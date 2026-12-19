import { describe, expect, it } from "vitest";
import {
  CHICAGO_CITATION_FORMAT,
  citedEntries,
  expandCitationMarkers,
  formatCitation,
  inlineCitation,
  mergeBibliographySources,
  parseBibliography
} from "./bibliography.js";

const SAMPLE = `@misc{smith2024quantum,
    title={Quantum Computing Advances in Machine Learning},
    author={Smith, John R. and Johnson, Mary L.},
    year={2024},
    eprint={2401.12345},
    archivePrefix={arXiv},
    primaryClass={quant-ph},
    doi={10.48550/arXiv.2401.12345},
    url={https://arxiv.org/abs/2401.12345}
}`;

describe("bibliography", () => {
  it("parses a BibTeX entry and formats it", () => {
    const [entry] = parseBibliography(SAMPLE);
    expect(entry).toMatchObject({ key: "smith2024quantum", type: "misc" });
    expect(formatCitation(entry!, "- @author (@date) : @title. @url.", 4)).toBe(
      "- Smith, John R., and Johnson, Mary L. (2024) : Quantum Computing Advances in Machine Learning. https://arxiv.org/abs/2401.12345."
    );
    expect(formatCitation(entry!, CHICAGO_CITATION_FORMAT, 4)).toBe(
      "    Smith, John R., and Johnson, Mary L. (2024). Quantum Computing Advances in Machine Learning. https://arxiv.org/abs/2401.12345."
    );
    expect(inlineCitation(entry!)).toBe("(Smith and Johnson 2024)");
    expect(formatCitation(entry!, "@author", 0)).toContain("Smith, John R., and Johnson, Mary L.");
    expect(expandCitationMarkers("[@smith2024quantum]", [entry!], "#sup{@number} (@author @year)", 0)).toBe("#sup{1} (Smith, John R., and Johnson, Mary L. 2024)");
  });

  it("numbers citations by first appearance and keeps only those", () => {
    const slides = [{
      hidden: false,
      elements: [
        { hidden: false, type: "text", x: 0, y: 10, markdown: "See [@alpha]." },
        { hidden: false, type: "text", x: 0, y: 400, markdown: "[@beta] and [@alpha]." },
        { hidden: true, type: "text", x: 0, y: 0, markdown: "[@gamma]" }
      ]
    }];
    const entries = parseBibliography("@misc{gamma, title={Gamma}}\n@misc{alpha, title={Alpha}}\n@misc{beta, title={Beta}}\n@misc{unused, title={Unused}}");
    const cited = citedEntries(slides, entries);
    expect(cited.map((entry) => entry.key)).toEqual(["alpha", "beta"]);
    expect(expandCitationMarkers("[@beta] [@alpha]", cited, "@number", 0)).toBe("2 1");
  });

  it("keeps citation entries added on either side", () => {
    const base = "";
    const ours = "@misc{alpha, title={Alpha}, year={2020}}";
    const theirs = "@misc{beta, title={Beta}, year={2021}}";
    const merged = mergeBibliographySources(base, ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(parseBibliography(merged.text).map((entry) => entry.key)).toEqual(["alpha", "beta"]);
    const clash = mergeBibliographySources(base, "@misc{alpha, title={One}}", "@misc{alpha, title={Two}}");
    expect(clash.conflicts.map((conflict) => conflict.key)).toEqual(["alpha"]);
  });

  it("replaces only known citation markers", () => {
    const entries = parseBibliography(SAMPLE);
    expect(expandCitationMarkers("See [@smith2024quantum] and [@missing].", entries)).toBe(
      "See (Smith and Johnson 2024) and [@missing]."
    );
  });

  it("keeps an ellipsis in a title and an escaped brace in the next entry", () => {
    const [entry] = parseBibliography("@misc{dots, title={What is... this}, url={https://example.com/a..b}}");
    expect(formatCitation(entry!, "@title @url", 0)).toContain("What is... this");
    expect(formatCitation(entry!, "@url", 0)).toContain("a..b");
    const entries = parseBibliography("@misc{one, title={A \\{ B}}\n@misc{two, title={Kept}}");
    expect(entries.map((item) => item.key)).toEqual(["one", "two"]);
    expect(entries[0]?.fields.title).toContain("A");
    expect(entries[0]?.fields.title).toContain("B");
  });

  it("numbers a citation that exists only in a layout, a slot, or a component", () => {
    const entries = parseBibliography("@misc{layoutKey, title={Layout}}\n@misc{slotKey, title={Slot}}\n@misc{cardKey, title={Card}}\n@misc{hiddenKey, title={Hidden}}");
    const deck = {
      layouts: {
        title: {
          elements: [
            { id: "layout-text", hidden: false, type: "text", x: 10, y: 20, markdown: "[@layoutKey]", placeholder: { prompt: "Title" } },
            { id: "layout-slot", hidden: false, type: "text", x: 10, y: 80, markdown: "Prompt", placeholder: { prompt: "Prompt" } },
            { id: "hidden-group", hidden: true, type: "group", x: 0, y: 0, width: 10, height: 10 },
            { id: "hidden-child", hidden: false, type: "text", x: 0, y: 0, parentId: "hidden-group", markdown: "[@hiddenKey]" }
          ]
        }
      },
      components: {
        card: {
          width: 100,
          height: 100,
          elements: [{ id: "card-text", hidden: false, type: "text", x: 0, y: 0, markdown: "[@cardKey]" }]
        }
      },
      slides: [{
        hidden: false,
        layout: "title",
        slots: { "layout-slot": { markdown: "[@slotKey]" } },
        elements: [{ id: "instance", hidden: false, type: "component", componentId: "card", x: 40, y: 200, width: 100, height: 100 }]
      }]
    };
    expect(citedEntries(deck, entries).map((entry) => entry.key)).toEqual(["layoutKey", "slotKey", "cardKey"]);
  });

  it("keeps @string and comments when both sides edit different entries", () => {
    const shared = "@string{jan = {January}}\n@comment{keep this}\n";
    const base = `${shared}@misc{alpha, title={A}}\n@misc{beta, title={B}}`;
    const ours = `${shared}@misc{alpha, title={Ours}}\n@misc{beta, title={B}}`;
    const theirs = `${shared}@misc{alpha, title={A}}\n@misc{beta, title={Theirs}}`;
    const merged = mergeBibliographySources(base, ours, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.text).toContain("@string{jan = {January}}");
    expect(merged.text).toContain("@comment{keep this}");
    expect(parseBibliography(merged.text).map((entry) => entry.fields.title)).toEqual(["Ours", "Theirs"]);
  });

  it("resolves a citation conflict back to the base entry", () => {
    const base = "@misc{alpha, title={Base}}";
    const merged = mergeBibliographySources(base, "@misc{alpha, title={Ours}}", "@misc{alpha, title={Theirs}}", new Map([["alpha", "base"]]));
    expect(merged.conflicts).toEqual([]);
    expect(parseBibliography(merged.text)[0]?.fields.title).toBe("Base");
  });

  it("keeps a string macro that exists on only one side", () => {
    const base = "@misc{alpha, title={A}}";
    const ours = "@string{pub = {Press}}\n@misc{alpha, title={A}}";
    const merged = mergeBibliographySources(base, ours, base);
    expect(merged.conflicts).toEqual([]);
    expect(merged.text).toContain("@string{pub = {Press}}");
    expect(merged.text).toContain("title={A}");
  });
});
