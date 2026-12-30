import { describe, expect, it } from "vitest";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDeck, duplicateElementOntoFollowingSlides, duplicateSlide, fitAspectBoxInSlide, fitChromeBox, morphMatchToken, parseDeckText, serializeDeck, slideSize } from "./schema.js";
import { renderDeckDocument, renderMarkdown } from "./render.js";
import { resolveAssetPath, resolveMediaPath } from "./assets.js";

describe("deck schema", () => {
  it("round trips a new deck", () => {
    const deck = createDeck("Product demo");
    const parsed = parseDeckText(serializeDeck(deck));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.deck.metadata.title).toBe("Product demo");
  });

  it("rejects duplicate identities and dangling references", () => {
    const duplicateSlides = createDeck();
    const repeated = structuredClone(duplicateSlides.slides[0]!);
    repeated.elements.forEach((element, index) => {
      element.id = `copy-${index}`;
      element.morphKey = `copy-morph-${index}`;
    });
    duplicateSlides.slides.push(repeated);
    const duplicateSlideResult = parseDeckText(JSON.stringify(duplicateSlides));
    expect(duplicateSlideResult.ok).toBe(false);
    if (!duplicateSlideResult.ok) expect(duplicateSlideResult.message).toContain("Duplicate slide id");

    const duplicateElements = createDeck();
    duplicateElements.slides[0]!.elements.push(structuredClone(duplicateElements.slides[0]!.elements[0]!));
    expect(parseDeckText(JSON.stringify(duplicateElements))).toMatchObject({ ok: false });

    const danglingAnimation = createDeck();
    danglingAnimation.slides[0]!.timeline.push({ id: "animation", targetElementId: "missing", phase: "entrance", effect: "fade", trigger: "onClick", delayMs: 0, durationMs: 500, easing: "ease-out" });
    expect(parseDeckText(JSON.stringify(danglingAnimation))).toMatchObject({ ok: false });

    const unknownGroup = createDeck();
    unknownGroup.slides[0]!.timeline.push({ id: "animation", targetElementId: unknownGroup.slides[0]!.elements[0]!.id, phase: "entrance", effect: "fade", trigger: "onClick", delayMs: 0, durationMs: 500, easing: "ease-out", groupId: "missing" });
    expect(parseDeckText(JSON.stringify(unknownGroup))).toMatchObject({ ok: false });

    const duplicateAnimations = createDeck();
    const elementId = duplicateAnimations.slides[0]!.elements[0]!.id;
    const step = { id: "animation", targetElementId: elementId, phase: "entrance" as const, effect: "fade" as const, trigger: "onClick" as const, delayMs: 0, durationMs: 500, easing: "ease-out" };
    duplicateAnimations.slides[0]!.timeline.push(step, { ...step });
    expect(parseDeckText(JSON.stringify(duplicateAnimations))).toMatchObject({ ok: false });

    const duplicateGroups = createDeck();
    const target = duplicateGroups.slides[0]!.elements[0]!.id;
    duplicateGroups.slides[0]!.animationGroups = [
      { id: "same", mode: "together", start: "click", at: 0 },
      { id: "same", mode: "chain", start: "click", at: 1 }
    ];
    duplicateGroups.slides[0]!.timeline = [{ id: "step-a", targetElementId: target, phase: "entrance", effect: "fade", trigger: "onClick", delayMs: 0, durationMs: 400, easing: "ease-out", groupId: "same" }];
    const duplicateGroupResult = parseDeckText(JSON.stringify(duplicateGroups));
    expect(duplicateGroupResult.ok).toBe(false);
    if (!duplicateGroupResult.ok) expect(duplicateGroupResult.message).toContain("Duplicate animation group id");
  });

  it("rejects unknown layouts", () => {
    const deck = createDeck();
    deck.slides[0]!.layout = "missing";
    const result = parseDeckText(JSON.stringify(deck));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("Unknown layout");
  });

  it("creates a portable light deck by default", () => {
    const deck = createDeck();
    const title = deck.slides[0]!.elements[0];

    expect(deck.theme).toMatchObject({ background: "#ffffff", foreground: "#111827" });
    expect(deck.theme.fontFamily).toContain("system-ui");
    expect(title).toMatchObject({ type: "text", style: { color: "#111827" } });
  });

  it("rejects malformed and future decks", () => {
    expect(parseDeckText("{").ok).toBe(false);
    expect(parseDeckText('{"schemaVersion":99}')).toMatchObject({ ok: false });
  });

  it("morphs a unique element name and ignores a blank or repeated name", () => {
    const deck = createDeck("Morph");
    const slide = deck.slides[0]!;
    const titled = slide.elements[0]!;
    titled.name = "Title";
    const blank = { ...titled, id: "blank", morphKey: "blank", name: undefined, markdown: "blank" };
    const cardA = { ...titled, id: "card-a", morphKey: "card-a", name: "Card", markdown: "a" };
    const cardB = { ...titled, id: "card-b", morphKey: "card-b", name: "Card", markdown: "b" };
    slide.elements.push(blank, cardA, cardB);

    expect(morphMatchToken(titled, slide.elements)).toBe("Title");
    expect(morphMatchToken(blank, slide.elements)).toBe("id:blank");
    expect(morphMatchToken(cardA, slide.elements)).toBe("id:card-a");
    expect(renderDeckDocument(deck)).toContain('data-morph-key="Title"');
    expect(renderDeckDocument(deck)).toContain('data-morph-key="id:blank"');
    expect(renderDeckDocument(deck)).not.toContain(`data-morph-key="${titled.morphKey}"`);
  });

  it("keeps morph keys but replaces element ids when duplicating", () => {
    const slide = createDeck().slides[0]!;
    const copy = duplicateSlide(slide);
    expect(copy.id).not.toBe(slide.id);
    expect(copy.elements[0]!.id).not.toBe(slide.elements[0]!.id);
    expect(copy.elements[0]!.morphKey).toBe(slide.elements[0]!.morphKey);
    expect(copy.elements[0]!.name).toBe(slide.elements[0]!.name);
  });

  it("blocks asset traversal", () => {
    expect(() => resolveAssetPath("/tmp/talk.slidepix.json", "../secret")).toThrow(/escapes/);
  });

  it("resolves linked media only inside explicitly allowed workspace roots", () => {
    const workspace = mkdtempSync(path.join(tmpdir(), "slidepix-schema-"));
    const deckPath = path.join(workspace, "decks", "talk.slidepix.json");

    expect(resolveMediaPath(deckPath, "../media/chart.png", "linked", [workspace]))
      .toBe(path.join(realpathSync(workspace), "media", "chart.png"));
    expect(() => resolveMediaPath(deckPath, "../../../secret", "linked", [workspace]))
      .toThrow(/workspace roots/);
  });

  it("treats media from older decks without a storage field as embedded", () => {
    const deck = createDeck();
    deck.slides[0]!.elements = [{
      id: "legacy-image", morphKey: "legacy-morph", type: "image", src: "legacy.png",
      x: 0, y: 0, width: 100, height: 100, rotation: 0, opacity: 1, z: 0, locked: false, hidden: false,
      crop: { x: 0, y: 0, width: 1, height: 1 }, borderRadius: 0, edgeFade: 0, border: { width: 0, color: "transparent" }
    } as typeof deck.slides[0]["elements"][number]];
    const raw = JSON.parse(JSON.stringify(deck));
    delete raw.slides[0].elements[0].storage;
    const parsed = parseDeckText(JSON.stringify(raw));

    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.deck.slides[0]!.elements[0]).toMatchObject({ storage: "embedded" });
  });

  it("treats slide background images without a storage field as embedded", () => {
    const raw = JSON.parse(serializeDeck(createDeck()));
    raw.slides[0].backgroundImage = { src: "background.png" };
    const parsed = parseDeckText(JSON.stringify(raw));

    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.deck.slides[0]!.backgroundImage).toEqual({ src: "background.png", storage: "embedded" });
  });

  it("adds a disabled shadow to shapes from older decks", () => {
    const deck = createDeck();
    const raw = JSON.parse(serializeDeck(deck));
    raw.slides[0].elements.push({
      id: "legacy-shape", morphKey: "legacy-shape-morph", type: "shape", shape: "rectangle",
      x: 0, y: 0, width: 100, height: 100, rotation: 0, opacity: 1, z: 1, locked: false, hidden: false,
      fill: "transparent", stroke: "transparent", strokeWidth: 0, borderRadius: 0
    });
    const parsed = parseDeckText(JSON.stringify(raw));

    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.deck.slides[0]!.elements.at(-1)).toMatchObject({ type: "shape", shadow: { enabled: false } });
  });

  it("preserves a locked image frame exactly when parsing", () => {
    const raw = JSON.parse(serializeDeck(createDeck()));
    raw.slides[0].elements.push({
      id: "locked-image", morphKey: "locked-image", type: "image", src: "photo.png",
      x: 0, y: 0, width: 400, height: 10, z: 1,
      lockAspectRatio: true, aspectRatio: 2
    });
    const parsed = parseDeckText(JSON.stringify(raw));

    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.deck.slides[0]!.elements.at(-1)).toMatchObject({ width: 400, height: 10, lockAspectRatio: true, aspectRatio: 2 });
  });

  it("round trips an audio element with playback defaults", () => {
    const deck = createDeck();
    const raw = JSON.parse(serializeDeck(deck));
    raw.slides[0].elements.push({
      id: "audio-1",
      morphKey: "audio-morph",
      type: "audio",
      src: "clip.mp3",
      x: 96,
      y: 140,
      width: 640,
      height: 80,
      z: 1
    });
    const parsed = parseDeckText(JSON.stringify(raw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.deck.slides[0]!.elements.at(-1)).toMatchObject({
      type: "audio",
      src: "clip.mp3",
      storage: "embedded",
      playback: { mode: "manual", muted: false, loop: false, controls: true, display: "controls" }
    });
  });

  it("round trips audio display and a morph pose audioPlay flag", () => {
    const deck = createDeck();
    const raw = JSON.parse(serializeDeck(deck));
    raw.slides[0].elements.push({
      id: "audio-1",
      morphKey: "audio-morph",
      type: "audio",
      src: "clip.mp3",
      x: 96,
      y: 140,
      width: 640,
      height: 80,
      z: 1,
      playback: { display: "hidden" }
    });
    raw.slides[0].morphStates = [{ id: "state-1", poses: { "audio-1": { x: 96, y: 140, width: 640, height: 80, audioPlay: true } } }];
    const parsed = parseDeckText(JSON.stringify(raw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.deck.slides[0]!.elements.at(-1)).toMatchObject({ playback: { display: "hidden" } });
    expect(parsed.deck.slides[0]!.morphStates[0]!.poses["audio-1"]?.audioPlay).toBe(true);
  });

  it("migrates a legacy counter format onto pad width and alignment", () => {
    const deck = createDeck();
    const raw = JSON.parse(serializeDeck(deck));
    raw.slides[0].elements.push({
      id: "counter-1",
      morphKey: "counter-morph",
      type: "counter",
      x: 96,
      y: 140,
      width: 480,
      height: 160,
      z: 1,
      format: "%03d",
      style: {}
    });
    const parsed = parseDeckText(JSON.stringify(raw));
    expect(parsed.ok, parsed.ok ? "" : parsed.message).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.deck.slides[0]!.elements.at(-1)).toMatchObject({ type: "counter", padWidth: 3, padAlign: "right", padZero: true, prefix: "", suffix: "" });
  });

  it("copies a slide counter motion onto a default pulse count step", () => {
    const deck = createDeck();
    const raw = JSON.parse(serializeDeck(deck));
    raw.slides[0].elements.push({
      id: "counter-1",
      morphKey: "counter-morph",
      type: "counter",
      x: 96,
      y: 140,
      width: 480,
      height: 160,
      z: 1,
      motion: "slide",
      style: {}
    });
    raw.slides[0].timeline.push({
      id: "count-1",
      targetElementId: "counter-1",
      phase: "entrance",
      effect: "count",
      trigger: "onClick",
      countMotion: "pulse",
      delayMs: 0,
      durationMs: 250,
      easing: "ease-out"
    });
    const parsed = parseDeckText(JSON.stringify(raw));
    expect(parsed.ok, parsed.ok ? "" : parsed.message).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.deck.slides[0]!.timeline.at(-1)).toMatchObject({ effect: "count", countMotion: "slide" });
  });

  it("round trips an html embed", () => {
    const deck = createDeck();
    const raw = JSON.parse(serializeDeck(deck));
    raw.slides[0].elements.push({
      id: "html-1",
      morphKey: "html-morph",
      type: "html",
      html: "<p>Hi</p>",
      x: 96,
      y: 140,
      width: 960,
      height: 540,
      z: 1
    });
    const parsed = parseDeckText(JSON.stringify(raw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.deck.slides[0]!.elements.at(-1)).toMatchObject({ type: "html", html: "<p>Hi</p>" });
  });

  it("round trips a manim element with defaults", () => {
    const deck = createDeck();
    const raw = JSON.parse(serializeDeck(deck));
    raw.slides[0].elements.push({
      id: "manim-1",
      morphKey: "manim-morph",
      type: "manim",
      x: 480,
      y: 270,
      width: 960,
      height: 540,
      rotation: 0,
      opacity: 1,
      z: 1,
      locked: false,
      hidden: false,
      script: "demo.manim.py",
      scene: "SlidePixScene",
      output: "video",
      quality: "medium",
      transparent: false,
      outputMedia: { src: "abc123.mp4", storage: "embedded" }
    });
    const parsed = parseDeckText(JSON.stringify(raw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.deck.slides[0]!.elements.at(-1)).toMatchObject({
      type: "manim",
      output: "video",
      orientation: "horizontal",
      quality: "medium",
      playback: { mode: "manual", controls: true },
      lockAspectRatio: true
    });
    expect(serializeDeck(parsed.deck)).toContain("\"type\": \"manim\"");
  });

  it("normalizes a table with editable Markdown cells", () => {
    const deck = createDeck();
    const raw = JSON.parse(serializeDeck(deck));
    raw.slides[0].elements.push({
      id: "table-1", morphKey: "table-morph", type: "table",
      x: 100, y: 100, width: 800, height: 400, rotation: 0, opacity: 1, z: 1, locked: false, hidden: false,
      rows: 2, columns: 2, cells: [["**Name**", "Value"], ["Alpha", "$x^2$"]]
    });
    const parsed = parseDeckText(JSON.stringify(raw));

    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.deck.slides[0]!.elements.at(-1)).toMatchObject({ type: "table", rows: 2, columns: 2, headerRow: true, style: { borderWidth: 2 } });
  });

  it("keeps pagination choices and fits a locked picture inside the slide", () => {
    const deck = createDeck("Numbers");
    deck.pageNumbers.enabled = false;
    deck.pageNumbers.format = "{n}/{total}";
    deck.slides[0]!.hidePageNumber = true;
    deck.slides[0]!.bibliography = true;
    const parsed = parseDeckText(serializeDeck(deck));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.deck.pageNumbers.enabled).toBe(false);
    expect(parsed.deck.pageNumbers.format).toBe("{n}/{total}");
    expect(parsed.deck.slides[0]!.hidePageNumber).toBe(true);
    expect(parsed.deck.slides[0]!.bibliography).toBe(true);
    expect(parsed.deck.bibliography.format).toContain("@author");
    expect(parsed.deck.bibliography.citationFormat).toBe("(@shortauthor @year)");
    const copy = duplicateElementOntoFollowingSlides({
      ...parsed.deck,
      slides: [...parsed.deck.slides, { ...parsed.deck.slides[0]!, id: "next", elements: [] }]
    }, parsed.deck.slides[0]!.id, parsed.deck.slides[0]!.elements[0]!.id);
    expect(copy.slides[1]!.elements[0]?.name).toBe(parsed.deck.slides[0]!.elements[0]?.name);
    expect(copy.slides[1]!.elements[0]?.id).not.toBe(parsed.deck.slides[0]!.elements[0]?.id);
    const stepped = duplicateElementOntoFollowingSlides({
      ...parsed.deck,
      slides: [
        parsed.deck.slides[0]!,
        { ...parsed.deck.slides[0]!, id: "next", elements: [] },
        { ...parsed.deck.slides[0]!, id: "after", elements: [] },
        { ...parsed.deck.slides[0]!, id: "third", elements: [] },
        { ...parsed.deck.slides[0]!, id: "fourth", elements: [] }
      ]
    }, parsed.deck.slides[0]!.id, parsed.deck.slides[0]!.elements[0]!.id, 2);
    expect(stepped.slides[1]!.elements).toHaveLength(0);
    expect(stepped.slides[2]!.elements).toHaveLength(1);
    expect(stepped.slides[3]!.elements).toHaveLength(0);
    expect(stepped.slides[4]!.elements).toHaveLength(1);
    const once = duplicateElementOntoFollowingSlides({
      ...parsed.deck,
      slides: [
        parsed.deck.slides[0]!,
        { ...parsed.deck.slides[0]!, id: "next", elements: [] },
        { ...parsed.deck.slides[0]!, id: "after", elements: [] }
      ]
    }, parsed.deck.slides[0]!.id, parsed.deck.slides[0]!.elements[0]!.id, 1, 1);
    expect(once.slides[1]!.elements).toHaveLength(1);
    expect(once.slides[2]!.elements).toHaveLength(0);
    const fitted = fitAspectBoxInSlide({ x: 100, y: 900, width: 1000, height: 100 }, 0.5, { width: 1920, height: 1080 });
    expect(fitted).toEqual({ x: 100, y: 0, width: 540, height: 1080 });
  });

  it("renders LaTeX as portable MathML", () => {
    expect(renderMarkdown("$x^2$")).toContain("<math");
  });

  it("defaults orientation to landscape and swaps a portrait page", () => {
    const deck = createDeck();
    expect(deck.slides[0]!.orientation).toBe("landscape");
    expect(slideSize(deck.size, "landscape")).toEqual({ width: 1920, height: 1080 });
    expect(slideSize(deck.size, "portrait")).toEqual({ width: 1080, height: 1920 });
    const numbers = fitChromeBox(deck.pageNumbers, deck.size, slideSize(deck.size, "portrait"));
    expect(numbers).toMatchObject({ x: 680, y: 1852, width: 368, height: 48 });
    const progress = fitChromeBox(
      { x: deck.pageNumbers.progress.x, y: deck.pageNumbers.progress.y, width: deck.pageNumbers.progress.width, height: deck.pageNumbers.progress.thickness },
      deck.size,
      slideSize(deck.size, "portrait")
    );
    expect(progress).toEqual({ x: 64, y: 1904, width: 952, height: 8 });
    const raw = JSON.parse(serializeDeck(deck)) as { slides: { orientation?: string }[] };
    delete raw.slides[0]!.orientation;
    const missing = parseDeckText(JSON.stringify(raw));
    expect(missing.ok && missing.deck.slides[0]!.orientation).toBe("landscape");
    deck.slides[0]!.orientation = "portrait";
    const parsed = parseDeckText(serializeDeck(deck));
    expect(parsed.ok && parsed.deck.slides[0]!.orientation).toBe("portrait");
    raw.slides[0]!.orientation = "square";
    expect(parseDeckText(JSON.stringify(raw)).ok).toBe(false);
  });

  it("emits syntactically valid presentation runtime code", () => {
    const html = renderDeckDocument(createDeck(), undefined, { mode: "present" });
    const script = html.match(/<script>([\s\S]*)<\/script>/)?.[1];
    expect(script).toBeTruthy();
    expect(() => new Function(script!)).not.toThrow();
  });
});
