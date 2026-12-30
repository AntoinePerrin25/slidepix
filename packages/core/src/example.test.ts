import { access, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { resolveMediaPath } from "./assets.js";
import { renderDeckDocument } from "./render.js";
import { parseDeckText } from "./schema.js";

const examplePath = fileURLToPath(new URL("../../../examples/slidepix-demo.slidepix.json", import.meta.url));

describe("visual regression example", () => {
  it("stays valid, renders, and keeps its embedded media", async () => {
    const parsed = parseDeckText(await readFile(examplePath, "utf8"));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.message);

    const { deck } = parsed;
    const html = renderDeckDocument(deck);
    for (const slide of deck.slides) expect(html).toContain(`data-slide-id="${slide.id}"`);

    const media = deck.slides.flatMap((slide) => slide.elements).filter((element) => element.type === "image" || element.type === "video" || element.type === "audio");
    for (const item of media) {
      expect(item.storage).toBe("embedded");
      await expect(access(resolveMediaPath(examplePath, item.src, item.storage))).resolves.toBeUndefined();
      if (item.type === "video" && item.poster) {
        await expect(access(resolveMediaPath(examplePath, item.poster, item.posterStorage ?? item.storage))).resolves.toBeUndefined();
      }
    }
  });
});

describe("bibliography example", () => {
  const deckPath = fileURLToPath(new URL("../../../examples/bibliography/citations.slidepix.json", import.meta.url));
  const bibPath = fileURLToPath(new URL("../../../examples/bibliography/references.bib", import.meta.url));

  it("renders every citation from the embedded source", async () => {
    const parsed = parseDeckText(await readFile(deckPath, "utf8"));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.message);
    const source = parsed.deck.bibliography.source;
    expect(parsed.deck.bibliography).toMatchObject({ storage: "linked", indent: 4, citationFormat: "(@shortauthor @year)#sup{@number} " });
    expect(source).toContain("smith2024quantum");
    expect(await readFile(bibPath, "utf8")).toContain("smith2024quantum");
    expect(parsed.deck.slides.filter((slide) => slide.bibliography)).toHaveLength(1);
    const html = renderDeckDocument(parsed.deck, undefined, { bibliographySource: source });
    expect(html).toContain("(Smith and Johnson 2024)<sup class=\"slidepix-citation-sup\">1</sup>");
    expect(html).toContain("(Turing 1950)");
    expect(html).toContain("(Vaswani, Shazeer, Parmar, and Uszkoreit 2017)");
    expect(html).toContain("[@absente]");
    expect(html).toContain("Quantum Computing Advances in Machine Learning");
    expect(html).toContain("https://arxiv.org/abs/1706.03762");
    expect(html).not.toContain("Unused");
  });
});
