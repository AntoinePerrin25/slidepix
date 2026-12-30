import { describe, expect, it } from "vitest";
import { addMorphState, applyMorphState, persistMorphSlide, removeMorphState, showMorphState } from "./morph-states.js";
import { createDeck, parseDeckText, serializeDeck } from "./schema.js";

describe("morph states", () => {
  it("adds a second pose, switches states, and writes the first state back on persist", () => {
    const deck = createDeck("Morph");
    const slide = deck.slides[0]!;
    const element = slide.elements[0]!;
    const startX = element.x;
    expect(addMorphState(slide, 0)).toBe(1);
    expect(slide.morphStates).toHaveLength(2);
    showMorphState(slide, 0, 1);
    element.x = startX + 80;
    persistMorphSlide(slide, 1);
    expect(slide.elements[0]!.x).toBe(startX);
    expect(slide.morphStates[1]!.poses[element.id]?.x).toBe(startX + 80);
    applyMorphState(slide, 1);
    expect(slide.elements[0]!.x).toBe(startX + 80);
  });

  it("round-trips morph states and rejects a morph step that names a missing state", () => {
    const deck = createDeck("Morph");
    const slide = deck.slides[0]!;
    addMorphState(slide, 0);
    slide.timeline.push({ id: "morph-1", targetElementId: slide.elements[0]!.id, phase: "entrance", effect: "morph", trigger: "onClick", morphTo: 1, delayMs: 0, durationMs: 500, easing: "ease-out" });
    const parsed = parseDeckText(serializeDeck(deck));
    expect(parsed.ok).toBe(true);
    slide.timeline[0]!.morphTo = 4;
    expect(parseDeckText(JSON.stringify(deck)).ok).toBe(false);
  });

  it("removes a state and keeps at least one", () => {
    const deck = createDeck("Morph");
    const slide = deck.slides[0]!;
    addMorphState(slide, 0);
    addMorphState(slide, 1);
    expect(removeMorphState(slide, 1, 2)).toBe(1);
    expect(slide.morphStates).toHaveLength(2);
    expect(removeMorphState(slide, 0, 1)).toBe(0);
  });

  it("keeps audioPlay on a morph pose when the slide geometry is synced", () => {
    const deck = createDeck("Audio morph");
    const slide = deck.slides[0]!;
    slide.elements.push({
      id: "audio-1",
      morphKey: "audio-1",
      type: "audio",
      src: "clip.mp3",
      storage: "embedded",
      x: 0,
      y: 0,
      width: 200,
      height: 80,
      rotation: 0,
      opacity: 1,
      z: 1,
      locked: false,
      hidden: false,
      playback: { mode: "manual", muted: false, loop: false, controls: true, display: "icon" }
    });
    addMorphState(slide, 0);
    slide.morphStates[0]!.poses["audio-1"]!.audioPlay = true;
    persistMorphSlide(slide, 0);
    expect(slide.morphStates[0]!.poses["audio-1"]?.audioPlay).toBe(true);
    expect(removeMorphState(slide, 0, 0)).toBe(0);
    expect(slide.morphStates).toHaveLength(1);
  });
});
