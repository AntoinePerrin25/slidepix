import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDeck, parseDeckText, serializeDeck } from "@slidepix/core";
import { executeDeck, searchCatalog } from "./code-mode";
import { runGuestCode } from "./sandbox";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("code mode", () => {
  it("returns catalog fields without a deck", async () => {
    const fields = await searchCatalog("return codemode.elements.text.fields");
    expect(fields).toContain("markdown");
    expect(await searchCatalog("return codemode.defaults.textColor")).toBe("theme.foreground");
    expect(await searchCatalog("return codemode.defaults.textFontSize")).toBe(48);
    expect(await searchCatalog("return codemode.defaults.unknownStyleKeysStripped")).toBe(true);
    expect(await searchCatalog("return codemode.morph")).toContain("previous visible");
    expect(await searchCatalog("return codemode.citations.indent")).toContain("bibliography");
    expect(await searchCatalog("return codemode.operations.find((item) => item.name === 'deck').returns")).toContain("author");
    expect(await searchCatalog("return codemode.examples.bibliography.source")).toContain("@misc");
    expect(await searchCatalog("return typeof slidepix")).toBe("undefined");
  });

  it("edits a deck through the slidepix API and leaves a read unchanged", async () => {
    const file = await deckFile();
    const edited = await executeDeck(file, `
      const slide = slidepix.slides()[0];
      slidepix.addElement(slide.id, { type: "text", name: "title", markdown: "# Hello", x: 96, y: 180, width: 1728, height: 160, style: { fontSize: 72, fontWeight: 700 } });
      slidepix.addSlide({ title: "Next", after: slide.id });
      slidepix.addSlide({ title: "After" });
      slidepix.duplicateFollowing(slide.id, slidepix.slide(slide.id).elements.find((item) => item.name === "title").id, 2);
      return slidepix.slides();
    `);
    expect(edited.changed).toBe(true);
    const parsed = parseDeckText(await readFile(file, "utf8"));
    if (!parsed.ok) throw new Error(parsed.message);
    expect(parsed.deck.slides).toHaveLength(3);
    expect(parsed.deck.slides[0]!.elements.some((element) => element.type === "text" && element.markdown === "# Hello")).toBe(true);
    expect(parsed.deck.slides[1]!.elements).toHaveLength(0);
    expect(parsed.deck.slides[2]!.elements).toHaveLength(1);
    const before = await readFile(file, "utf8");
    const read = await executeDeck(file, "return slidepix.deck().title");
    expect(read.changed).toBe(false);
    expect(await readFile(file, "utf8")).toBe(before);
  });

  it("does not save an invalid edit", async () => {
    const file = await deckFile();
    const before = await readFile(file, "utf8");
    await expect(executeDeck(file, "slidepix.addElement(1, { type: 'image' }); return true")).rejects.toThrow();
    expect(await readFile(file, "utf8")).toBe(before);
  });

  it("runs the authoring skill script in one execute", async () => {
    const reference = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.agents/skills/slidepix-pres/reference.md");
    const script = /```javascript\n([\s\S]*?)```/.exec(await readFile(reference, "utf8"))?.[1];
    if (!script) throw new Error("reference.md has no javascript block");
    const directory = await mkdtemp(path.join(tmpdir(), "slidepix-code-"));
    directories.push(directory);
    const file = path.join(directory, "oneshot.slidepix.json");
    const created = await executeDeck(file, script, true);
    expect(created.changed).toBe(true);
    expect(created.result).toEqual(["Opening", "Evidence", "Before", "After", "Steps", "Diagram", "References"]);
    const parsed = parseDeckText(await readFile(file, "utf8"));
    if (!parsed.ok) throw new Error(parsed.message);
    expect(parsed.deck.pageNumbers.progress).toMatchObject({ enabled: true, color: "#f97316" });
    expect(parsed.deck.bibliography.titleBox).toMatchObject({ x: 96, y: 96, width: 1728, height: 80 });
    expect(parsed.deck.slides[0]!.elements.every((element) => element.type !== "text" || !element.markdown.startsWith("#"))).toBe(true);
    const names = parsed.deck.slides.flatMap((slide) => slide.elements.map((element) => element.name).filter(Boolean));
    expect(names.filter((name) => name === "card")).toHaveLength(2);
  });

  it("authors slide chaining, morph states, and animation groups", async () => {
    const file = await deckFile();
    const edited = await executeDeck(file, `
      const title = slidepix.slide(1).elements[0];
      slidepix.addSlide({ title: "Next", after: 1 });
      slidepix.updateSlide(2, { advance: "afterPrevious", advanceDelayMs: 250 });
      const group = slidepix.addAnimationGroup(1, { mode: "chain", start: "click" });
      const step = slidepix.addAnimation(1, { targetElementId: title.id, effect: "fade", groupId: group.id });
      slidepix.addMorphState(1);
      slidepix.setMorphPose(1, 1, title.id, { x: title.x + 40, y: title.y });
      const morph = slidepix.addAnimation(1, { targetElementId: title.id, effect: "morph", morphTo: 1, trigger: "afterPrevious" });
      return { group: group.id, step: step.id, morph: morph.id, slide: slidepix.slide(1), next: slidepix.slide(2) };
    `);
    expect(edited.changed).toBe(true);
    const parsed = parseDeckText(await readFile(file, "utf8"));
    if (!parsed.ok) throw new Error(parsed.message);
    expect(parsed.deck.slides[1]).toMatchObject({ advance: "afterPrevious", advanceDelayMs: 250 });
    expect(parsed.deck.slides[0]!.animationGroups).toHaveLength(1);
    expect(parsed.deck.slides[0]!.morphStates.length).toBeGreaterThan(1);
    expect(parsed.deck.slides[0]!.timeline.some((step) => step.effect === "morph" && step.morphTo === 1)).toBe(true);
  });

  it("returns full markdown and keeps it across updateElement", async () => {
    const file = await deckFile();
    const markdown = "m".repeat(1000);
    const edited = await executeDeck(file, `
      const markdown = ${JSON.stringify(markdown)};
      const id = slidepix.addElement(1, { type: "text", markdown }).id;
      const seen = slidepix.slide(1).elements.find((item) => item.id === id);
      slidepix.updateElement(1, id, { markdown: seen.markdown });
      return { markdown: seen.markdown, preview: seen.preview };
    `);
    const seen = edited.result as { markdown: string; preview: string };
    expect(seen.markdown).toBe(markdown);
    expect(seen.preview.startsWith("m".repeat(800))).toBe(true);
    expect(seen.preview).not.toBe(markdown);
    const deck = await readDeck(file);
    const text = deck.slides[0]!.elements.find((element) => element.type === "text" && element.markdown === markdown);
    expect(text?.type === "text" ? text.markdown : "").toBe(markdown);
  });

  it("rejects unknown element fields and keeps transparent", async () => {
    const file = await deckFile();
    await executeDeck(file, `
      slidepix.addElement(1, { type: "manim", transparent: true });
      return true;
    `);
    await expect(executeDeck(file, `
      const id = slidepix.slide(1).elements.find((item) => item.type === "manim").id;
      slidepix.updateElement(1, id, { notAField: true });
      return id;
    `)).rejects.toThrow(/Unknown element field/);
    const deck = await readDeck(file);
    const manim = deck.slides.flatMap((slide) => slide.elements).find((element) => element.type === "manim");
    expect(manim?.type === "manim" ? manim.transparent : undefined).toBe(true);
  });

  it("patches morphKey, aspectRatio, bend, and outputMedia", async () => {
    const file = await deckFile();
    await executeDeck(file, `
      const text = slidepix.addElement(1, { type: "text", markdown: "Style" }).id;
      slidepix.updateElement(1, text, { style: { fontSize: 20, notAStyle: true } });
      const manim = slidepix.addElement(1, { type: "manim" }).id;
      slidepix.updateElement(1, manim, { morphKey: "scene-a", aspectRatio: 1.5, outputMedia: { src: "renders/scene.png", storage: "embedded" } });
      const vector = slidepix.addElement(1, { type: "vector", kind: "connector" }).id;
      slidepix.updateElement(1, vector, { bend: { x: 40, y: 20 }, morphKey: "link-a" });
      return true;
    `);
    const deck = await readDeck(file);
    const text = deck.slides.flatMap((slide) => slide.elements).find((element) => element.type === "text" && element.markdown === "Style");
    const manim = deck.slides.flatMap((slide) => slide.elements).find((element) => element.type === "manim");
    const vector = deck.slides.flatMap((slide) => slide.elements).find((element) => element.type === "vector");
    if (text?.type !== "text" || manim?.type !== "manim" || vector?.type !== "vector") throw new Error("missing element");
    expect(text.style.fontSize).toBe(20);
    expect(manim.morphKey).toBe("scene-a");
    expect(manim.aspectRatio).toBe(1.5);
    expect(manim.outputMedia).toEqual({ src: "renders/scene.png", storage: "embedded" });
    expect(vector.bend).toEqual({ x: 40, y: 20 });
    expect(vector.morphKey).toBe("link-a");
  });

  it("rejects crop, edgeFade, and border on video", async () => {
    const file = await deckFile();
    const before = await readFile(file, "utf8");
    await expect(executeDeck(file, `
      slidepix.addElement(1, { type: "video", src: "clip.mp4", storage: "linked", crop: { x: 0, y: 0, width: 1, height: 1 } });
      return true;
    `)).rejects.toThrow(/crop/);
    expect(await readFile(file, "utf8")).toBe(before);
    await executeDeck(file, `slidepix.addElement(1, { type: "video", src: "clip.mp4", storage: "linked" }); return true;`);
    await expect(executeDeck(file, `
      const id = slidepix.slide(1).elements.find((item) => item.type === "video").id;
      slidepix.updateElement(1, id, { edgeFade: 4, border: { width: 2, color: "#fff" } });
      return id;
    `)).rejects.toThrow(/edgeFade|border/);
  });

  it("does not write a created deck when the script only reads", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "slidepix-code-"));
    directories.push(directory);
    const file = path.join(directory, "fresh.slidepix.json");
    const read = await executeDeck(file, "return { title: slidepix.deck().title, slides: slidepix.slides().length }", true);
    expect(read.changed).toBe(false);
    expect(read.result).toEqual({ title: "Untitled deck", slides: 1 });
    await expect(readFile(file, "utf8")).rejects.toThrow();
  });

  it("aborts when the deck file changes before the write", async () => {
    const file = await deckFile();
    const original = await readFile(file, "utf8");
    const raced = original.replaceAll("Untitled deck", "Raced title");
    await expect(executeDeck(file, "slidepix.setMetadata({ title: 'Next title' }); return true", false, {
      beforeWrite: async () => { await writeFile(file, raced); }
    })).rejects.toThrow(/changed while the edit/);
    expect(await readFile(file, "utf8")).toBe(raced);
    expect((await readdir(path.dirname(file))).some((name) => name.endsWith(".tmp"))).toBe(false);

    const directory = path.dirname(file);
    const missing = path.join(directory, "missing.slidepix.json");
    await expect(executeDeck(missing, "slidepix.setMetadata({ title: 'Next title' }); return true", true, {
      beforeWrite: async () => { await writeFile(missing, "{\"appeared\":true}"); }
    })).rejects.toThrow(/appeared while the edit/);
    expect(await readFile(missing, "utf8")).toBe("{\"appeared\":true}");
    expect((await readdir(directory)).some((name) => name.endsWith(".tmp"))).toBe(false);
  });

  it("treats a null every as omitted when limit is set", async () => {
    const file = await deckFile();
    const edited = await executeDeck(file, `
      slidepix.addSlide({ title: "Two" });
      slidepix.addSlide({ title: "Three" });
      const id = slidepix.addElement(1, { type: "text", markdown: "Keep" }).id;
      slidepix.duplicateFollowing(1, id, undefined, 1);
      return slidepix.slides().map((slide) => slide.elementCount);
    `);
    expect(edited.result).toEqual([2, 1, 0]);
  });

  it("adds an audio element and rejects an escaping embedded path", async () => {
    const file = await deckFile();
    await executeDeck(file, `slidepix.addElement(1, { type: "audio", src: "clip.mp3", storage: "linked", playback: { mode: "autoplay" } }); return true;`);
    const deck = await readDeck(file);
    const audio = deck.slides[0]!.elements.find((element) => element.type === "audio");
    expect(audio).toMatchObject({ type: "audio", src: "clip.mp3", storage: "linked", height: 80, playback: { mode: "autoplay", display: "controls" } });
    await executeDeck(file, `slidepix.updateElement(1, ${JSON.stringify(audio!.id)}, { playback: { display: "icon" } }); slidepix.addMorphState(1); slidepix.setMorphPose(1, 1, ${JSON.stringify(audio!.id)}, { audioPlay: true }); return true;`);
    const updated = await readDeck(file);
    const icon = updated.slides[0]!.elements.find((element) => element.type === "audio");
    expect(icon).toMatchObject({ playback: { display: "icon" } });
    expect(updated.slides[0]!.morphStates[1]!.poses[icon!.id]?.audioPlay).toBe(true);
    await expect(executeDeck(file, `slidepix.addElement(1, { type: "audio", src: "../secret.mp3", storage: "embedded" }); return true;`)).rejects.toThrow(/escapes/);
  });

  it("adds an html embed", async () => {
    const file = await deckFile();
    await executeDeck(file, `slidepix.addElement(1, { type: "html", html: "<p>Embed</p>" }); return true;`);
    const deck = await readDeck(file);
    const embed = deck.slides[0]!.elements.find((element) => element.type === "html");
    expect(embed).toMatchObject({ type: "html", html: "<p>Embed</p>", width: 960, height: 540 });
  });

  it("rejects an embedded path that escapes the asset directory", async () => {
    const file = await deckFile();
    const before = await readFile(file, "utf8");
    await expect(executeDeck(file, `
      slidepix.addElement(1, { type: "image", src: "../secret.png", storage: "embedded" });
      return true;
    `)).rejects.toThrow(/escapes/);
    await expect(executeDeck(file, `
      slidepix.addElement(1, { type: "video", src: "clip.mp4", storage: "linked", poster: "../secret.png" });
      return true;
    `)).rejects.toThrow(/escapes/);
    expect(await readFile(file, "utf8")).toBe(before);
    const saved = await executeDeck(file, `
      slidepix.addElement(1, { type: "image", src: "photos/a.png", storage: "embedded" });
      return true;
    `);
    expect(saved.changed).toBe(true);
  });

  it("uses the deck theme, stable names, and distinct positions", async () => {
    const file = await deckFile();
    await executeDeck(file, `
      slidepix.setTheme({ background: "#0b1020", foreground: "#f8fafc", accent: "#f97316", fontFamily: "Georgia, serif" });
      slidepix.addElement(1, { type: "text", markdown: "Dark" });
      slidepix.addElement(1, { type: "shape", shape: "ellipse" });
      slidepix.addElement(1, { type: "vector", kind: "path" });
      slidepix.addElement(1, { type: "table", rows: 2, columns: 2, cells: [["A", "B"], ["C", "D"]] });
      return true;
    `);
    const deck = await readDeck(file);
    const elements = deck.slides[0]!.elements;
    const text = elements.find((element) => element.type === "text" && element.markdown === "Dark");
    const shape = elements.find((element) => element.type === "shape");
    const vector = elements.find((element) => element.type === "vector");
    const table = elements.find((element) => element.type === "table");
    if (text?.type !== "text" || shape?.type !== "shape" || vector?.type !== "vector" || table?.type !== "table") throw new Error("missing element");
    expect(text.style).toMatchObject({ color: "#f8fafc", fontFamily: "Georgia, serif", fontSize: 48, lineHeight: 1.2 });
    expect(text.style.color).not.toBe("#111827");
    expect(shape.fill).toBe("#f97316");
    expect(vector.stroke).toBe("#f8fafc");
    expect(table.style).toMatchObject({ color: "#f8fafc", fontFamily: "Georgia, serif", fontSize: 30 });
    expect(text.name).toMatch(/^text-/);
    expect(shape.name).toMatch(/^shape-/);
    expect(text.z).toBeGreaterThan(0);
    expect(shape.z).toBeGreaterThan(text.z);
    expect(text.x === shape.x && text.y === shape.y).toBe(false);
  });

  it("inserts a slide at index 0 and refits a Manim orientation", async () => {
    const file = await deckFile();
    const inserted = await executeDeck(file, `
      const added = slidepix.addSlide({ title: "Opening", index: 0 });
      const id = slidepix.addElement(added.id, { type: "manim", x: 80, y: 80, width: 1600, height: 900, orientation: "horizontal" }).id;
      slidepix.updateElement(added.id, id, { orientation: "vertical" });
      return { index: added.index, first: slidepix.slides()[0].title };
    `);
    expect(inserted.result).toEqual({ index: 1, first: "Opening" });
    const deck = await readDeck(file);
    const manim = deck.slides[0]!.elements.find((element) => element.type === "manim");
    if (manim?.type !== "manim") throw new Error("missing manim");
    expect(manim.orientation).toBe("vertical");
    expect(manim.aspectRatio).toBeCloseTo(9 / 16);
    expect(manim.width / manim.height).toBeCloseTo(9 / 16, 5);
    expect(manim.height).toBeLessThanOrEqual(deck.size.width);
  });

  it("stores a layout image, keeps ids, and clears a slot", async () => {
    const file = await deckFile();
    await executeDeck(file, `
      slidepix.defineLayout({
        id: "hero",
        name: "Hero",
        background: "#112233",
        backgroundImage: { src: "hero.png", storage: "linked" },
        elements: [
          { id: "title-slot", type: "text", markdown: "Title", placeholder: { role: "title", prompt: "Title" } },
          { id: "photo-slot", type: "image", src: "placeholder", placeholder: { role: "image", prompt: "Photo" } }
        ]
      });
      slidepix.applyLayout(1, "hero");
      slidepix.setSlot(1, "title-slot", { markdown: "Hello" });
      slidepix.setSlot(1, "photo-slot", { src: "photo.png", storage: "linked" });
      slidepix.setSlot(1, "title-slot", null);
      slidepix.setSlot(1, "photo-slot", null);
      return true;
    `);
    let deck = await readDeck(file);
    expect(deck.layouts.hero?.backgroundImage).toEqual({ src: "hero.png", storage: "linked" });
    expect(deck.layouts.hero?.elements.map((element) => element.id)).toEqual(["title-slot", "photo-slot"]);
    expect(deck.slides[0]!.slots).toEqual({});
    await expect(executeDeck(file, `
      slidepix.defineLayout({ id: "bare", backgroundImage: { src: "hero.png" }, elements: [] });
      return true;
    `)).rejects.toThrow(/storage/);
    await executeDeck(file, `
      slidepix.defineLayout({
        id: "hero",
        name: "Hero",
        background: null,
        backgroundImage: null,
        elements: [{ id: "title-slot", type: "text", markdown: "Kept", placeholder: { role: "title", prompt: "Title" } }]
      });
      return true;
    `);
    deck = await readDeck(file);
    expect(deck.layouts.hero?.background).toBeUndefined();
    expect(deck.layouts.hero?.backgroundImage).toBeUndefined();
    expect(deck.layouts.hero?.elements[0]?.id).toBe("title-slot");
  });

  it("rejects setSlot on a chart placeholder", async () => {
    const file = await deckFile();
    await expect(executeDeck(file, `
      slidepix.defineLayout({
        id: "charts",
        elements: [{ id: "chart-slot", type: "chart", chart: "bar", placeholder: { role: "chart", prompt: "Chart" } }]
      });
      slidepix.applyLayout(1, "charts");
      slidepix.setSlot(1, "chart-slot", { markdown: "nope" });
      return true;
    `)).rejects.toThrow(/Chart placeholder/);
  });

  it("creates a missing deck and keeps host process out of the guest", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "slidepix-code-"));
    directories.push(directory);
    const file = path.join(directory, "new.slidepix.json");
    const created = await executeDeck(file, "slidepix.setMetadata({ title: 'Created' }); return slidepix.deck().title", true);
    expect(created).toMatchObject({ changed: true, result: "Created" });
    expect(() => runGuestCode("return slidepix.deck.constructor('return process.version')()", {
      deck: () => ({ title: "x" })
    })).toThrow();
  });
});

async function readDeck(file: string) {
  const parsed = parseDeckText(await readFile(file, "utf8"));
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.deck;
}

async function deckFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "slidepix-code-"));
  directories.push(directory);
  const file = path.join(directory, "talk.slidepix.json");
  await writeFile(file, serializeDeck(createDeck("Untitled deck")));
  return file;
}
