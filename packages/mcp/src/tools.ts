import { readFile } from "node:fs/promises";
import { parseDeckText, type Deck, type Slide, type SlideElement } from "@slidepix/core";

export async function loadDeck(deckPath: string): Promise<Deck> {
  const parsed = parseDeckText(await readFile(deckPath, "utf8"));
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.deck;
}

/** Ids and indices are returned in deck order. An empty array selects nothing. Both filters is an error. */
export function selectSlides(deck: Deck, slideIds?: string[], indices?: number[]): Slide[] {
  if (slideIds !== undefined && indices !== undefined) {
    throw new Error("Pass slideIds or indices, not both.");
  }
  if (slideIds !== undefined) {
    if (slideIds.length === 0) return [];
    const wanted = new Set(slideIds);
    const slides = deck.slides.filter((slide) => wanted.has(slide.id));
    const missing = slideIds.filter((id) => !slides.some((slide) => slide.id === id));
    if (missing.length) throw new Error(`Unknown slide IDs: ${missing.join(", ")}`);
    return slides;
  }
  if (indices !== undefined) {
    if (indices.length === 0) return [];
    for (const index of indices) {
      if (!Number.isInteger(index) || index < 1 || index > deck.slides.length) {
        throw new Error(`Slide index ${index} is out of range (indices are 1-based).`);
      }
    }
    const wanted = new Set(indices);
    return deck.slides.filter((_, position) => wanted.has(position + 1));
  }
  return [...deck.slides];
}

export function inspectDeckSlides(deck: Deck, slides: readonly Slide[]) {
  return slides.map((slide) => compactSlide(deck, slide));
}

function compactSlide(deck: Deck, slide: Slide) {
  const view: Record<string, unknown> = {
    id: slide.id,
    index: deck.slides.findIndex((item) => item.id === slide.id) + 1,
    title: slide.title,
    orientation: slide.orientation,
    transition: slide.transition,
    elements: slide.elements.map(compactElement)
  };
  if (slide.notes.trim()) view.notes = slide.notes;
  if (slide.hidden) view.hidden = true;
  if (slide.bibliography) view.bibliography = true;
  if (slide.hidePageNumber) view.hidePageNumber = true;
  if (slide.layout) view.layout = slide.layout;
  if (slide.background) view.background = slide.background;
  if (slide.advance !== "click") view.advance = slide.advance;
  if (slide.advanceDelayMs) view.advanceDelayMs = slide.advanceDelayMs;
  if (slide.timeline.length) view.timeline = slide.timeline.map(compactStep);
  if (slide.animationGroups.length) view.animationGroups = slide.animationGroups;
  if (slide.morphStates.length) view.morphStates = slide.morphStates.map((state, index) => ({ index, id: state.id, poses: state.poses }));
  return view;
}

function compactStep(step: Slide["timeline"][number]) {
  const view: Record<string, unknown> = {
    id: step.id,
    targetElementId: step.targetElementId,
    effect: step.effect,
    trigger: step.trigger
  };
  if (step.phase !== "entrance") view.phase = step.phase;
  if (step.direction) view.direction = step.direction;
  if (step.morphTo !== undefined) view.morphTo = step.morphTo;
  if (step.countMode) view.countMode = step.countMode;
  if (step.countBy !== undefined) view.countBy = step.countBy;
  if (step.countTo !== undefined) view.countTo = step.countTo;
  if (step.countStage !== undefined) view.countStage = step.countStage;
  if (step.delayMs) view.delayMs = step.delayMs;
  if (step.durationMs !== 500) view.durationMs = step.durationMs;
  if (step.groupId) view.groupId = step.groupId;
  return view;
}

function compactElement(element: SlideElement) {
  const view: Record<string, unknown> = {
    id: element.id,
    type: element.type,
    x: element.x,
    y: element.y,
    width: element.width,
    height: element.height
  };
  if (element.name) view.name = element.name;
  if (element.z) view.z = element.z;
  if (element.rotation) view.rotation = element.rotation;
  if (element.opacity !== 1) view.opacity = element.opacity;
  if (element.hidden) view.hidden = true;
  if (element.locked) view.locked = true;
  if (element.parentId) view.parentId = element.parentId;
  if (element.type === "text") {
    view.markdown = element.markdown;
    if (element.style.fontSize !== 48) view.fontSize = element.style.fontSize;
    if (element.style.color) view.color = element.style.color;
  } else if (element.type === "shape") {
    view.shape = element.shape;
    view.fill = element.fill;
  } else if (element.type === "image" || element.type === "video" || element.type === "audio") {
    view.src = element.src;
    view.storage = element.storage;
    if (element.type === "audio") view.display = element.playback.display;
  } else if (element.type === "table") {
    view.rows = element.rows;
    view.columns = element.columns;
  } else if (element.type === "vector") {
    view.kind = element.kind;
  } else if (element.type === "component") {
    view.componentId = element.componentId;
  } else if (element.type === "chart") {
    view.chart = element.chart;
    view.series = element.series;
  } else if (element.type === "counter") {
    view.value = element.value;
    view.from = element.from;
    view.to = element.to;
    view.step = element.step;
    if (element.stages.length) view.stages = element.stages;
  } else if (element.type === "html") {
    view.html = element.html.length > 800 ? `${element.html.slice(0, 800)}…` : element.html;
  } else if (element.type === "mermaid") {
    view.source = element.source;
  } else if (element.type === "manim") {
    view.output = element.output;
    if (element.scene) view.scene = element.scene;
  }
  return view;
}
