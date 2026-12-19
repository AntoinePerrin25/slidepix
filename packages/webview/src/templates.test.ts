import { createDeck } from "@slidepix/core";
import { describe, expect, it } from "vitest";
import { applySlideTemplate, buildTemplateElements, slideTemplates, templateReference } from "./templates";

const theme = {
  background: "#ffffff",
  foreground: "#111827",
  accent: "#2563eb",
  fontFamily: "sans-serif"
};

function overlaps(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean {
  return a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
}

describe("slide templates", () => {
  it("builds every template inside the page without overlapping regions", () => {
    let n = 0;
    const ids = () => `id-${n += 1}`;
    for (const template of slideTemplates) {
      const elements = buildTemplateElements(template, theme, templateReference, ids);
      expect(elements.length).toBe(template.regions.length);
      expect(new Set(elements.map((element) => element.name)).size).toBe(elements.length);
      for (const element of elements) {
        expect(element.x).toBeGreaterThanOrEqual(0);
        expect(element.y).toBeGreaterThanOrEqual(0);
        expect(element.x + element.width).toBeLessThanOrEqual(templateReference.width);
        expect(element.y + element.height).toBeLessThanOrEqual(templateReference.height);
      }
      for (let left = 0; left < elements.length; left += 1) {
        for (let right = left + 1; right < elements.length; right += 1) {
          expect(overlaps(elements[left]!, elements[right]!), `${template.id} regions overlap`).toBe(false);
        }
      }
    }
  });

  it("places two images on the left of the text", () => {
    const template = slideTemplates.find((item) => item.id === "two-images-text");
    expect(template).toBeDefined();
    const elements = buildTemplateElements(template!, theme, { width: 1920, height: 1080 }, () => crypto.randomUUID());
    const images = elements.filter((element) => element.type === "image");
    const body = elements.find((element) => element.name === "body");
    expect(images).toHaveLength(2);
    expect(body?.type).toBe("text");
    expect(images.every((image) => image.type === "image" && image.src === "placeholder" && image.x + image.width <= (body?.x ?? 0))).toBe(true);
    expect(images[0]!.y + images[0]!.height).toBeLessThanOrEqual(images[1]!.y);
    expect(images.every((image) => image.type === "image" && image.placeholder?.prompt === "Add an image")).toBe(true);
  });

  it("scales type with the slide height", () => {
    const title = slideTemplates[0]!;
    const elements = buildTemplateElements(title, theme, { width: 960, height: 540 }, () => crypto.randomUUID());
    const heading = elements.find((element) => element.name === "title");
    expect(heading?.type === "text" && heading.style.fontSize).toBe(38);
  });

  it("reuses a layout of the same name and fills a blank slide in place", () => {
    const deck = createDeck("Talk");
    let n = 0;
    const ids = () => `made-${n += 1}`;
    const first = applySlideTemplate(deck, deck.slides[0]!.id, "image-text", ids);
    expect("error" in first).toBe(false);
    if ("error" in first) return;
    expect(deck.slides).toHaveLength(2);
    expect(deck.slides[1]).toMatchObject({ title: "Image and text", layout: expect.any(String) });
    expect(Object.keys(deck.layouts)).toHaveLength(1);

    const blankId = "blank";
    deck.slides.push({ ...deck.slides[1]!, id: blankId, title: "Slide 4", elements: [], layout: undefined, slots: {} });
    const second = applySlideTemplate(deck, blankId, "image-text", ids);
    expect(second).toMatchObject({ slideId: blankId });
    expect(deck.slides).toHaveLength(3);
    expect(Object.keys(deck.layouts)).toHaveLength(1);
    expect(deck.slides.find((slide) => slide.id === blankId)).toMatchObject({ title: "Image and text", layout: deck.slides[1]!.layout });

    const replaced = applySlideTemplate(deck, blankId, "title", ids);
    expect(replaced).toMatchObject({ slideId: blankId });
    expect(deck.slides).toHaveLength(3);
    expect(deck.slides.find((slide) => slide.id === blankId)?.layout).not.toBe(deck.slides[1]!.layout);
  });
});
