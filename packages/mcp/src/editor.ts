import { randomUUID } from "node:crypto";
import { normalizeAssetReference, resolveAssetPath } from "@slidepix/core/assets";
import {
  addMorphState,
  animationStepSchema,
  captureMorphPose,
  deckSchema,
  dropAnimationTargets,
  duplicateElementOntoFollowingSlides,
  elementSchema,
  ensureMorphStates,
  fitAspectBoxInSlide,
  insertAnimationGroup,
  insertAnimationStep,
  manimElementAspectRatio,
  parseDeckText,
  patchAnimationGroup,
  readAnimationBlocks,
  releaseAnimationGroup,
  removeAnimationStep,
  removeMorphState,
  slideSize,
  writeAnimationBlocks,
  type AnimationStep,
  type Deck,
  type Slide,
  type SlideElement
} from "@slidepix/core";

const PLACEHOLDER_SRC = "placeholder";
const TEXT_FONT_SIZE = 48;
const TEXT_LINE_HEIGHT = 1.2;
const TABLE_FONT_SIZE = 30;
const PLACE_X = 96;
const PLACE_Y = 140;
const PLACE_STEP_X = 32;
const PLACE_STEP_Y = 28;
const VIDEO_REJECTED = ["crop", "edgeFade", "border"] as const;

const COMMON_KEYS = ["x", "y", "width", "height", "rotation", "opacity", "z", "locked", "hidden", "name", "alt", "parentId", "morphKey"] as const;
const TEXT_STYLE_KEYS = ["fontFamily", "fontSize", "fontWeight", "color", "textAlign", "verticalAlign", "lineHeight", "padding"] as const;
const TABLE_STYLE_KEYS = [...TEXT_STYLE_KEYS, "headerFill", "cellFill", "borderColor", "borderWidth"] as const;
const CROP_KEYS = ["x", "y", "width", "height"] as const;
const BORDER_KEYS = ["width", "color"] as const;
const SHADOW_KEYS = ["enabled", "color", "offsetX", "offsetY", "blur"] as const;
const PLAYBACK_KEYS = ["mode", "muted", "loop", "controls"] as const;
const AUDIO_PLAYBACK_KEYS = ["mode", "muted", "loop", "controls", "display"] as const;
const OUTPUT_MEDIA_KEYS = ["src", "storage"] as const;
const BEND_KEYS = ["x", "y"] as const;
const ANCHOR_KEYS = ["x", "y", "elementId", "anchor"] as const;
const PLACEHOLDER_KEYS = ["role", "prompt"] as const;
const DATA_LINK_KEYS = ["elementId", "roles"] as const;
const SHEET_KEYS = ["headers", "roles", "rows", "source"] as const;
const CLEARABLE = new Set(["name", "alt", "parentId", "placeholder", "poster", "script", "scene", "outputMedia", "aspectRatio", "bend", "from", "to", "dataLink", "sheet"]);

const ELEMENT_PATCH: Record<SlideElement["type"], { scalars: readonly string[]; nested: Record<string, readonly string[]> }> = {
  text: { scalars: ["markdown"], nested: { style: TEXT_STYLE_KEYS } },
  image: { scalars: ["src", "storage", "borderRadius", "edgeFade", "lockAspectRatio", "aspectRatio"], nested: { crop: CROP_KEYS, border: BORDER_KEYS } },
  video: { scalars: ["src", "storage", "poster", "posterStorage", "borderRadius", "lockAspectRatio", "aspectRatio"], nested: { playback: PLAYBACK_KEYS } },
  audio: { scalars: ["src", "storage"], nested: { playback: AUDIO_PLAYBACK_KEYS } },
  html: { scalars: ["html"], nested: {} },
  manim: { scalars: ["script", "scene", "output", "orientation", "quality", "transparent", "lockAspectRatio", "aspectRatio"], nested: { outputMedia: OUTPUT_MEDIA_KEYS, playback: PLAYBACK_KEYS } },
  shape: { scalars: ["shape", "fill", "stroke", "strokeWidth", "borderRadius"], nested: { shadow: SHADOW_KEYS } },
  table: { scalars: ["rows", "columns", "cells", "headerRow"], nested: { style: TABLE_STYLE_KEYS } },
  vector: { scalars: ["kind", "d", "svg", "fill", "stroke", "strokeWidth", "markerStart", "markerEnd", "routing"], nested: { bend: BEND_KEYS, from: ANCHOR_KEYS, to: ANCHOR_KEYS } },
  group: { scalars: [], nested: {} },
  component: { scalars: ["componentId"], nested: {} },
  chart: { scalars: ["chart", "categories", "series", "legend", "valueLabels"], nested: { dataLink: DATA_LINK_KEYS, sheet: SHEET_KEYS } },
  mermaid: { scalars: ["source", "background", "foreground", "accent"], nested: {} },
  counter: { scalars: ["value", "from", "to", "step", "stages", "decimals", "prefix", "suffix", "padWidth", "padAlign", "padZero", "curve", "motion", "bindMorph"], nested: { style: ["fontFamily", "fontSize", "fontWeight", "color", "textAlign"] } }
};

type Storage = "embedded" | "linked";

interface ElementDefaults {
  theme: Deck["theme"];
  siblings: readonly { z: number }[];
}

export interface SlidepixEditor {
  api: Record<string, (...args: unknown[]) => unknown>;
  snapshot(): Deck;
}

export function createEditor(initial: Deck, deckPath?: string): SlidepixEditor {
  let deck = cloneDeck(initial);
  const commit = (mutate: (draft: Deck) => unknown): unknown => {
    const draft = cloneDeck(deck);
    const value = mutate(draft);
    deck = validate(draft, deckPath);
    return value;
  };

  const api: Record<string, (...args: unknown[]) => unknown> = {
    deck: () => ({
      title: deck.metadata.title,
      author: deck.metadata.author,
      size: deck.size,
      theme: deck.theme,
      slideCount: deck.slides.length,
      header: deck.header.enabled ? deck.header.text : "",
      footer: deck.footer.enabled ? deck.footer.text : ""
    }),
    slides: () => deck.slides.map((slide, index) => ({
      id: slide.id,
      index: index + 1,
      title: slide.title,
      hidden: slide.hidden,
      bibliography: slide.bibliography,
      orientation: slide.orientation,
      elementCount: slide.elements.length
    })),
    slide: (ref: unknown) => viewSlide(deck, resolveSlide(deck, ref)),
    addSlide: (input?: unknown) => commit((draft) => addSlide(draft, object(input ?? {}, "addSlide"))),
    updateSlide: (ref: unknown, patch: unknown) => commit((draft) => updateSlide(draft, ref, object(patch, "updateSlide patch"))),
    removeSlide: (ref: unknown) => commit((draft) => removeSlide(draft, ref)),
    addElement: (ref: unknown, input: unknown) => commit((draft) => addElement(draft, ref, object(input, "addElement"))),
    updateElement: (ref: unknown, elementId: unknown, patch: unknown) => commit((draft) => updateElement(draft, ref, elementId, object(patch, "updateElement patch"))),
    removeElement: (ref: unknown, elementId: unknown) => commit((draft) => removeElement(draft, ref, elementId)),
    duplicateFollowing: (ref: unknown, elementId: unknown, every?: unknown, limit?: unknown) => commit((draft) => {
      const slide = resolveSlide(draft, ref);
      const id = stringArg(elementId, "element id");
      if (!slide.elements.some((element) => element.id === id)) throw new Error(`Unknown element ID: ${id}`);
      const step = every === undefined || every === null ? undefined : positiveInteger(every, "every");
      const cap = limit === undefined || limit === null ? undefined : positiveInteger(limit, "limit");
      duplicateElementOntoFollowingSlides(draft, slide.id, id, step, cap);
      return { elementId: id, every: step ?? 1, ...(cap === undefined ? {} : { limit: cap }) };
    }),
    setMetadata: (patch: unknown) => commit((draft) => {
      Object.assign(draft.metadata, pick(object(patch, "setMetadata"), ["title", "author", "description"]));
      return { title: draft.metadata.title };
    }),
    setTheme: (patch: unknown) => commit((draft) => {
      Object.assign(draft.theme, pick(object(patch, "setTheme"), ["background", "foreground", "accent", "fontFamily"]));
      return draft.theme;
    }),
    setHeader: (patch: unknown) => commit((draft) => assignChrome(draft.header, object(patch, "setHeader"))),
    setFooter: (patch: unknown) => commit((draft) => assignChrome(draft.footer, object(patch, "setFooter"))),
    setPageNumbers: (patch: unknown) => commit((draft) => {
      const value = object(patch, "setPageNumbers");
      const { progress, ...rest } = value;
      Object.assign(draft.pageNumbers, pick(rest, ["enabled", "format", "color", "fontSize", "align", "x", "y", "width", "height"]));
      if (progress !== undefined) Object.assign(draft.pageNumbers.progress, object(progress, "progress"));
      return { enabled: draft.pageNumbers.enabled };
    }),
    setBibliography: (patch: unknown) => commit((draft) => {
      const value = object(patch, "setBibliography");
      const { titleBox, listBox, ...rest } = value;
      Object.assign(draft.bibliography, pick(rest, ["file", "storage", "source", "title", "format", "citationFormat", "indent"]));
      if (titleBox !== undefined) Object.assign(draft.bibliography.titleBox, object(titleBox, "titleBox"));
      if (listBox !== undefined) Object.assign(draft.bibliography.listBox, object(listBox, "listBox"));
      return { title: draft.bibliography.title };
    }),
    addAnimation: (ref: unknown, input: unknown) => commit((draft) => addAnimation(draft, ref, object(input, "addAnimation"))),
    updateAnimation: (ref: unknown, animationId: unknown, patch: unknown) => commit((draft) => updateAnimation(draft, ref, animationId, object(patch, "updateAnimation patch"))),
    removeAnimation: (ref: unknown, animationId: unknown) => commit((draft) => removeAnimation(draft, ref, animationId)),
    addAnimationGroup: (ref: unknown, input?: unknown) => commit((draft) => addAnimationGroup(draft, ref, object(input ?? {}, "addAnimationGroup"))),
    updateAnimationGroup: (ref: unknown, groupId: unknown, patch: unknown) => commit((draft) => updateAnimationGroup(draft, ref, groupId, object(patch, "updateAnimationGroup patch"))),
    removeAnimationGroup: (ref: unknown, groupId: unknown) => commit((draft) => removeAnimationGroup(draft, ref, groupId)),
    addMorphState: (ref: unknown) => commit((draft) => addSlideMorphState(draft, ref)),
    removeMorphState: (ref: unknown, index: unknown) => commit((draft) => removeSlideMorphState(draft, ref, index)),
    setMorphPose: (ref: unknown, index: unknown, elementId: unknown, pose: unknown) => commit((draft) => setMorphPose(draft, ref, index, elementId, object(pose, "setMorphPose"))),
    defineLayout: (input: unknown) => commit((draft) => defineCollection(draft, "layouts", object(input, "defineLayout"))),
    defineComponent: (input: unknown) => commit((draft) => defineCollection(draft, "components", object(input, "defineComponent"))),
    applyLayout: (ref: unknown, layoutId: unknown) => commit((draft) => {
      const slide = resolveSlide(draft, ref);
      if (layoutId === null || layoutId === "") { delete slide.layout; return { id: slide.id }; }
      const id = stringArg(layoutId, "layout id");
      if (!draft.layouts[id]) throw new Error(`Unknown layout: ${id}`);
      slide.layout = id;
      return { id: slide.id, layout: id };
    }),
    setSlot: (ref: unknown, elementId: unknown, patch: unknown) => commit((draft) => setSlot(draft, ref, elementId, patch))
  };

  return { api, snapshot: () => cloneDeck(deck) };
}

function slideOrientation(value: unknown): Slide["orientation"] {
  if (value === undefined || value === "landscape") return "landscape";
  if (value === "portrait") return "portrait";
  throw new Error("Slide orientation must be landscape or portrait.");
}

function addSlide(deck: Deck, input: Record<string, unknown>): { id: string; index: number } {
  const created: Slide = {
    id: randomUUID(),
    title: typeof input.title === "string" ? input.title : "Untitled slide",
    notes: typeof input.notes === "string" ? input.notes : "",
    hidden: false,
    bibliography: input.bibliography === true,
    hidePageNumber: false,
    orientation: slideOrientation(input.orientation),
    advance: "click",
    advanceDelayMs: 0,
    transition: { type: "none", durationMs: 500, easing: "ease-in-out", ...(input.transition && typeof input.transition === "object" ? input.transition as Slide["transition"] : {}) },
    timeline: [],
    animationGroups: [],
    morphStates: [],
    slots: {},
    elements: []
  };
  if (typeof input.background === "string") created.background = input.background;
  else if (input.background !== undefined && input.background !== null) throw new Error("background must be a color or null.");
  if (input.backgroundImage != null) created.backgroundImage = readBackgroundImage(input.backgroundImage);
  const at = insertionIndex(deck, input);
  deck.slides.splice(at, 0, created);
  return { id: created.id, index: at + 1 };
}

function insertionIndex(deck: Deck, input: Record<string, unknown>): number {
  const hasIndex = input.index !== undefined && input.index !== null;
  const hasAfter = input.after !== undefined && input.after !== null;
  if (hasIndex && hasAfter) throw new Error("addSlide accepts either index or after, not both.");
  if (hasIndex) {
    const index = input.index;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index > deck.slides.length) {
      throw new Error("addSlide index must be an integer from 0 through the slide count.");
    }
    return index;
  }
  if (hasAfter) return indexOf(deck, input.after) + 1;
  return deck.slides.length;
}

function updateSlide(deck: Deck, ref: unknown, patch: Record<string, unknown>): { id: string } {
  const slide = resolveSlide(deck, ref);
  const { transition, backgroundImage, background, layout, orientation, advance, advanceDelayMs, ...rest } = pick(patch, ["title", "notes", "hidden", "bibliography", "hidePageNumber", "background", "backgroundImage", "transition", "layout", "orientation", "advance", "advanceDelayMs"]);
  Object.assign(slide, rest);
  if (advance !== undefined) {
    if (advance !== "click" && advance !== "afterPrevious") throw new Error("advance must be click or afterPrevious.");
    slide.advance = advance;
  }
  if (advanceDelayMs !== undefined) {
    if (typeof advanceDelayMs !== "number" || !Number.isInteger(advanceDelayMs) || advanceDelayMs < 0 || advanceDelayMs > 60_000) throw new Error("advanceDelayMs must be an integer from 0 to 60000.");
    slide.advanceDelayMs = advanceDelayMs;
  }
  if (orientation !== undefined) slide.orientation = slideOrientation(orientation);
  if (transition !== undefined) slide.transition = { ...slide.transition, ...object(transition, "transition") };
  if (background === null) delete slide.background;
  else if (typeof background === "string") slide.background = background;
  else if (background !== undefined) throw new Error("background must be a color or null.");
  if (backgroundImage === null) delete slide.backgroundImage;
  else if (backgroundImage !== undefined) slide.backgroundImage = readBackgroundImage(backgroundImage);
  if (layout === null || layout === "") delete slide.layout;
  else if (typeof layout === "string") {
    if (!deck.layouts[layout]) throw new Error(`Unknown layout: ${layout}`);
    slide.layout = layout;
  }
  return { id: slide.id };
}

function removeSlide(deck: Deck, ref: unknown): { id: string } {
  if (deck.slides.length < 2) throw new Error("A deck must keep at least one slide.");
  const index = indexOf(deck, ref);
  const [removed] = deck.slides.splice(index, 1);
  return { id: removed!.id };
}

function addElement(deck: Deck, ref: unknown, input: Record<string, unknown>): { id: string } {
  const slide = resolveSlide(deck, ref);
  const element = elementSchema.parse(elementInput(input, { theme: deck.theme, siblings: slide.elements }));
  slide.elements.push(element);
  return { id: element.id };
}

function updateElement(deck: Deck, ref: unknown, elementId: unknown, patch: Record<string, unknown>): { id: string } {
  const slide = resolveSlide(deck, ref);
  const id = stringArg(elementId, "element id");
  const index = slide.elements.findIndex((element) => element.id === id);
  const current = slide.elements[index];
  if (!current) throw new Error(`Unknown element ID: ${id}`);
  if (current.type === "video") {
    const rejected = VIDEO_REJECTED.filter((key) => key in patch);
    if (rejected.length) throw new Error(`Video elements do not accept ${rejected.join(", ")}.`);
  }
  const spec = ELEMENT_PATCH[current.type];
  const nested = { placeholder: PLACEHOLDER_KEYS, ...spec.nested };
  const allowed = new Set<string>([...COMMON_KEYS, ...spec.scalars, ...Object.keys(nested)]);
  const unknown = Object.keys(patch).filter((key) => !allowed.has(key));
  if (unknown.length) throw new Error(`Unknown element field: ${unknown.join(", ")}.`);
  const next: Record<string, unknown> = { ...current };
  for (const key of [...COMMON_KEYS, ...spec.scalars]) {
    if (!(key in patch)) continue;
    if (patch[key] === null && CLEARABLE.has(key)) delete next[key];
    else next[key] = patch[key];
  }
  for (const [key, keys] of Object.entries(nested)) {
    if (!(key in patch)) continue;
    if (patch[key] === null && CLEARABLE.has(key)) {
      delete next[key];
      continue;
    }
    next[key] = assignKnown(next[key], patch[key], keys, key, key === "style");
    if (key === "outputMedia" && next.outputMedia && typeof next.outputMedia === "object") {
      const media = next.outputMedia as Record<string, unknown>;
      if (media.storage === undefined) media.storage = "embedded";
    }
  }
  const parsed = withManimOrientation(current, elementSchema.parse(next), deck, slide);
  slide.elements[index] = parsed;
  return { id };
}

function withManimOrientation(current: SlideElement, parsed: SlideElement, deck: Deck, slide: Slide): SlideElement {
  if (parsed.type !== "manim" || current.type !== "manim") return parsed;
  if (!parsed.lockAspectRatio || parsed.orientation === current.orientation) return parsed;
  const aspectRatio = manimElementAspectRatio(parsed.orientation);
  const fitted = fitAspectBoxInSlide(parsed, aspectRatio, slideSize(deck.size, slide.orientation));
  return elementSchema.parse({ ...parsed, ...fitted, aspectRatio });
}

function removeElement(deck: Deck, ref: unknown, elementId: unknown): { id: string } {
  const slide = resolveSlide(deck, ref);
  const id = stringArg(elementId, "element id");
  const index = slide.elements.findIndex((element) => element.id === id);
  if (index < 0) throw new Error(`Unknown element ID: ${id}`);
  const removed = new Set([id]);
  const walk = (parentId: string) => { for (const element of slide.elements) if (element.parentId === parentId) { removed.add(element.id); walk(element.id); } };
  walk(id);
  slide.elements = slide.elements.filter((element) => !removed.has(element.id)).map((element) => {
    if (element.parentId && removed.has(element.parentId)) delete element.parentId;
    if (element.type === "vector") {
      if (element.from?.elementId && removed.has(element.from.elementId)) delete element.from.elementId;
      if (element.to?.elementId && removed.has(element.to.elementId)) delete element.to.elementId;
    }
    if (element.type === "chart" && element.dataLink && removed.has(element.dataLink.elementId)) delete element.dataLink;
    return element;
  });
  dropAnimationTargets(slide, removed);
  return { id };
}

function addAnimation(deck: Deck, ref: unknown, input: Record<string, unknown>): { id: string } {
  const slide = resolveSlide(deck, ref);
  const groupId = typeof input.groupId === "string" ? input.groupId : undefined;
  const step = animationStepSchema.parse({ id: randomUUID(), phase: "entrance", effect: "fade", trigger: "onClick", delayMs: 0, durationMs: 500, easing: "ease-out", ...input });
  if (!slide.elements.some((element) => element.id === step.targetElementId)) throw new Error(`Unknown element ID: ${step.targetElementId}`);
  if (step.effect === "morph" || (step.effect === "count" && step.countMode === "state")) prepareMorphAnimation(slide, step);
  const blocks = readAnimationBlocks(slide);
  const groupIndex = groupId === undefined ? undefined : blocks.findIndex((block) => block.kind === "group" && block.group.id === groupId);
  if (groupId !== undefined && (groupIndex === undefined || groupIndex < 0)) throw new Error(`Unknown animation group: ${groupId}`);
  writeAnimationBlocks(slide, insertAnimationStep(blocks, step, groupIndex));
  return { id: step.id };
}

function updateAnimation(deck: Deck, ref: unknown, animationId: unknown, patch: Record<string, unknown>): { id: string } {
  const slide = resolveSlide(deck, ref);
  const id = stringArg(animationId, "animation id");
  const current = slide.timeline.find((step) => step.id === id);
  if (!current) throw new Error(`Unknown animation ID: ${id}`);
  const next = animationStepSchema.parse({ ...current, ...pick(patch, ["targetElementId", "phase", "effect", "trigger", "direction", "morphTo", "countMode", "countBy", "countTo", "countStage", "countCurve", "countMotion", "delayMs", "durationMs", "easing", "groupId"]) });
  if (!slide.elements.some((element) => element.id === next.targetElementId)) throw new Error(`Unknown element ID: ${next.targetElementId}`);
  if (next.effect === "morph" || (next.effect === "count" && next.countMode === "state")) prepareMorphAnimation(slide, next);
  const blocks = readAnimationBlocks(slide).map((block) => {
    if (block.kind === "step") return block.step.id === id ? { kind: "step" as const, step: next } : block;
    return { ...block, members: block.members.map((step) => step.id === id ? next : step) };
  });
  writeAnimationBlocks(slide, blocks);
  return { id };
}

function removeAnimation(deck: Deck, ref: unknown, animationId: unknown): { id: string } {
  const slide = resolveSlide(deck, ref);
  const id = stringArg(animationId, "animation id");
  if (!slide.timeline.some((step) => step.id === id)) throw new Error(`Unknown animation ID: ${id}`);
  writeAnimationBlocks(slide, removeAnimationStep(readAnimationBlocks(slide), id));
  return { id };
}

function addAnimationGroup(deck: Deck, ref: unknown, input: Record<string, unknown>): { id: string } {
  const slide = resolveSlide(deck, ref);
  const id = typeof input.id === "string" && input.id.trim() ? input.id : randomUUID();
  const mode = input.mode === "chain" ? "chain" : "together";
  const start = input.start === "together" || input.start === "chain" ? input.start : "click";
  writeAnimationBlocks(slide, insertAnimationGroup(readAnimationBlocks(slide), { id, mode, start, at: slide.timeline.length }));
  return { id };
}

function updateAnimationGroup(deck: Deck, ref: unknown, groupId: unknown, patch: Record<string, unknown>): { id: string } {
  const slide = resolveSlide(deck, ref);
  const id = stringArg(groupId, "animation group id");
  const blocks = readAnimationBlocks(slide);
  const index = blocks.findIndex((block) => block.kind === "group" && block.group.id === id);
  if (index < 0) throw new Error(`Unknown animation group: ${id}`);
  const next: { mode?: "together" | "chain"; start?: "click" | "together" | "chain" } = {};
  if (patch.mode !== undefined) {
    if (patch.mode !== "together" && patch.mode !== "chain") throw new Error("mode must be together or chain.");
    next.mode = patch.mode;
  }
  if (patch.start !== undefined) {
    if (patch.start !== "click" && patch.start !== "together" && patch.start !== "chain") throw new Error("start must be click, together, or chain.");
    next.start = patch.start;
  }
  writeAnimationBlocks(slide, patchAnimationGroup(blocks, index, next));
  return { id };
}

function removeAnimationGroup(deck: Deck, ref: unknown, groupId: unknown): { id: string } {
  const slide = resolveSlide(deck, ref);
  const id = stringArg(groupId, "animation group id");
  const blocks = readAnimationBlocks(slide);
  const index = blocks.findIndex((block) => block.kind === "group" && block.group.id === id);
  if (index < 0) throw new Error(`Unknown animation group: ${id}`);
  writeAnimationBlocks(slide, releaseAnimationGroup(blocks, index));
  return { id };
}

function addSlideMorphState(deck: Deck, ref: unknown): { index: number } {
  const slide = resolveSlide(deck, ref);
  return { index: addMorphState(slide, Math.max(0, slide.morphStates.length - 1)) };
}

function removeSlideMorphState(deck: Deck, ref: unknown, index: unknown): { index: number } {
  const slide = resolveSlide(deck, ref);
  if (typeof index !== "number" || !Number.isInteger(index)) throw new Error("morph state index must be an integer.");
  return { index: removeMorphState(slide, index, 0) };
}

function setMorphPose(deck: Deck, ref: unknown, index: unknown, elementId: unknown, pose: Record<string, unknown>): { id: string } {
  const slide = resolveSlide(deck, ref);
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= Math.max(1, slide.morphStates.length)) throw new Error("Unknown morph state.");
  const id = stringArg(elementId, "element id");
  const element = slide.elements.find((item) => item.id === id);
  if (!element) throw new Error(`Unknown element ID: ${id}`);
  ensureMorphStates(slide);
  const state = slide.morphStates[index];
  if (!state) throw new Error("Unknown morph state.");
  state.poses[id] = captureMorphPose({ ...element, ...pick(pose, ["x", "y", "width", "height", "rotation", "opacity", "value", "audioPlay"]) } as SlideElement, state.poses[id]);
  return { id };
}

function prepareMorphAnimation(slide: Slide, step: AnimationStep): void {
  ensureMorphStates(slide);
  if (slide.morphStates.length < 2) addMorphState(slide, 0);
  step.morphTo = Math.min(step.morphTo ?? 1, slide.morphStates.length - 1);
}

function elementInput(input: Record<string, unknown>, defaults: ElementDefaults): Record<string, unknown> {
  const type = input.type;
  if (typeof type !== "string") throw new Error("addElement requires a type.");
  if (type === "video") {
    const rejected = VIDEO_REJECTED.filter((key) => key in input);
    if (rejected.length) throw new Error(`Video elements do not accept ${rejected.join(", ")}.`);
  }
  const id = typeof input.id === "string" && input.id.trim() ? input.id : randomUUID();
  const size = type === "manim" ? { width: 1280, height: 720 } : { width: 800, height: 140 };
  const step = defaults.siblings.length % 12;
  const base = {
    id,
    morphKey: typeof input.morphKey === "string" && input.morphKey.trim() ? input.morphKey : randomUUID(),
    x: numberOr(input.x, PLACE_X + step * PLACE_STEP_X),
    y: numberOr(input.y, PLACE_Y + step * PLACE_STEP_Y),
    width: numberOr(input.width, size.width),
    height: numberOr(input.height, size.height),
    rotation: numberOr(input.rotation, 0),
    opacity: numberOr(input.opacity, 1),
    z: numberOr(input.z, nextZ(defaults.siblings)),
    locked: input.locked === true,
    hidden: input.hidden === true,
    name: typeof input.name === "string" && input.name.trim() ? input.name : `${type}-${id.slice(0, 4)}`,
    alt: typeof input.alt === "string" ? input.alt : undefined,
    parentId: typeof input.parentId === "string" ? input.parentId : undefined,
    placeholder: input.placeholder === undefined ? undefined : assignKnown(undefined, input.placeholder, PLACEHOLDER_KEYS, "placeholder", false),
    type
  };
  if (type === "text") {
    return { ...base, markdown: typeof input.markdown === "string" ? input.markdown : "", style: { fontFamily: defaults.theme.fontFamily, fontSize: TEXT_FONT_SIZE, fontWeight: 400, color: defaults.theme.foreground, textAlign: "left", verticalAlign: "top", lineHeight: TEXT_LINE_HEIGHT, padding: 8, ...knownFields(input.style, TEXT_STYLE_KEYS, "style") } };
  }
  if (type === "shape") {
    return { ...base, shape: input.shape ?? "rectangle", fill: input.fill ?? defaults.theme.accent, stroke: input.stroke ?? "transparent", strokeWidth: numberOr(input.strokeWidth, 0), borderRadius: numberOr(input.borderRadius, 0), shadow: { enabled: false, color: "#00000040", offsetX: 0, offsetY: 12, blur: 24, ...knownFields(input.shadow, SHADOW_KEYS, "shadow") } };
  }
  if (type === "image") {
    return { ...base, src: input.src, storage: mediaStorage(input.storage), crop: { x: 0, y: 0, width: 1, height: 1, ...knownFields(input.crop, CROP_KEYS, "crop") }, borderRadius: numberOr(input.borderRadius, 0), edgeFade: numberOr(input.edgeFade, 0), border: { width: 0, color: "transparent", ...knownFields(input.border, BORDER_KEYS, "border") }, lockAspectRatio: input.lockAspectRatio !== false, ...(typeof input.aspectRatio === "number" ? { aspectRatio: input.aspectRatio } : {}) };
  }
  if (type === "video") {
    return { ...base, src: input.src, storage: mediaStorage(input.storage), ...(typeof input.poster === "string" ? { poster: input.poster } : {}), posterStorage: mediaStorage(input.posterStorage), borderRadius: numberOr(input.borderRadius, 0), lockAspectRatio: input.lockAspectRatio !== false, ...(typeof input.aspectRatio === "number" ? { aspectRatio: input.aspectRatio } : {}), playback: { mode: "manual", muted: false, loop: false, controls: true, ...knownFields(input.playback, PLAYBACK_KEYS, "playback") } };
  }
  if (type === "audio") {
    return { ...base, height: numberOr(input.height, 80), src: input.src, storage: mediaStorage(input.storage), playback: { mode: "manual", muted: false, loop: false, controls: true, display: "controls", ...knownFields(input.playback, AUDIO_PLAYBACK_KEYS, "playback") } };
  }
  if (type === "html") {
    return { ...base, width: numberOr(input.width, 960), height: numberOr(input.height, 540), html: typeof input.html === "string" ? input.html : "" };
  }
  if (type === "table") {
    return { ...base, rows: numberOr(input.rows, 3), columns: numberOr(input.columns, 3), cells: Array.isArray(input.cells) ? input.cells : [], headerRow: input.headerRow !== false, style: { fontFamily: defaults.theme.fontFamily, fontSize: TABLE_FONT_SIZE, fontWeight: 400, color: defaults.theme.foreground, headerFill: "#e0e7ff", cellFill: "#ffffff", borderColor: "#94a3b8", borderWidth: 2, textAlign: "left", verticalAlign: "middle", padding: 10, ...knownFields(input.style, TABLE_STYLE_KEYS, "style") } };
  }
  if (type === "manim") {
    const orientation = input.orientation ?? "horizontal";
    const aspectRatio = typeof input.aspectRatio === "number"
      ? input.aspectRatio
      : orientation === "horizontal" || orientation === "vertical"
        ? manimElementAspectRatio(orientation)
        : undefined;
    return { ...base, script: input.script, scene: input.scene, output: input.output ?? "image", orientation, quality: input.quality ?? "medium", transparent: input.transparent === true, ...(aspectRatio === undefined ? {} : { aspectRatio }), outputMedia: input.outputMedia, lockAspectRatio: input.lockAspectRatio !== false, playback: { mode: "manual", muted: false, loop: false, controls: true, ...knownFields(input.playback, PLAYBACK_KEYS, "playback") } };
  }
  if (type === "vector") {
    return { ...base, kind: input.kind ?? "path", d: typeof input.d === "string" ? input.d : "", svg: typeof input.svg === "string" ? input.svg : "", fill: input.fill ?? "transparent", stroke: input.stroke ?? defaults.theme.foreground, strokeWidth: numberOr(input.strokeWidth, 4), markerStart: input.markerStart ?? "none", markerEnd: input.markerEnd ?? (input.kind === "connector" ? "arrow" : "none"), routing: input.routing ?? "straight", bend: input.bend, from: input.from, to: input.to };
  }
  if (type === "group") return base;
  if (type === "component") return { ...base, componentId: input.componentId };
  if (type === "chart") {
    return { ...base, chart: input.chart ?? "bar", categories: Array.isArray(input.categories) ? input.categories : ["A", "B", "C"], series: Array.isArray(input.series) ? input.series : [{ name: "Series", values: [1, 2, 3] }], legend: input.legend !== false, valueLabels: input.valueLabels === true, dataLink: input.dataLink, sheet: input.sheet };
  }
  if (type === "mermaid") {
    return {
      ...base,
      source: typeof input.source === "string" ? input.source : "flowchart TD\n  Start --> Finish",
      ...(typeof input.background === "string" ? { background: input.background } : {}),
      ...(typeof input.foreground === "string" ? { foreground: input.foreground } : {}),
      ...(typeof input.accent === "string" ? { accent: input.accent } : {})
    };
  }
  if (type === "counter") {
    return {
      ...base,
      value: numberOr(input.value, 0),
      from: numberOr(input.from, 0),
      to: numberOr(input.to, 100),
      step: numberOr(input.step, 1),
      stages: Array.isArray(input.stages) ? input.stages : [],
      decimals: numberOr(input.decimals, 0),
      prefix: typeof input.prefix === "string" ? input.prefix : "",
      suffix: typeof input.suffix === "string" ? input.suffix : "",
      padWidth: numberOr(input.padWidth, 0),
      padAlign: input.padAlign === "left" || input.padAlign === "center" || input.padAlign === "right" ? input.padAlign : "right",
      padZero: input.padZero === true,
      curve: input.curve ?? "linear",
      motion: input.motion ?? "pulse",
      bindMorph: input.bindMorph === true,
      style: { fontFamily: defaults.theme.fontFamily, fontSize: 72, fontWeight: 700, color: defaults.theme.foreground, textAlign: "center", ...knownFields(input.style, ["fontFamily", "fontSize", "fontWeight", "color", "textAlign"], "style") }
    };
  }
  throw new Error(`Unknown element type: ${type}`);
}

function defineCollection(deck: Deck, key: "layouts" | "components", input: Record<string, unknown>): { id: string } {
  const id = typeof input.id === "string" && input.id ? input.id : randomUUID();
  const elements: SlideElement[] = [];
  if (Array.isArray(input.elements)) {
    for (const item of input.elements) {
      elements.push(elementSchema.parse(elementInput(object(item, "element"), { theme: deck.theme, siblings: elements })));
    }
  }
  if (key === "layouts") {
    const layout: Deck["layouts"][string] = { name: typeof input.name === "string" ? input.name : "Layout", elements };
    if (typeof input.background === "string") layout.background = input.background;
    else if (input.background !== undefined && input.background !== null) throw new Error("layout background must be a color or null.");
    if (input.backgroundImage != null) layout.backgroundImage = readBackgroundImage(input.backgroundImage);
    deck.layouts[id] = layout;
  } else {
    deck.components[id] = { name: typeof input.name === "string" ? input.name : "Component", width: numberOr(input.width, 640), height: numberOr(input.height, 360), elements };
  }
  return { id };
}

function setSlot(deck: Deck, ref: unknown, elementId: unknown, patch: unknown): { id: string } {
  const slide = resolveSlide(deck, ref);
  const layout = slide.layout ? deck.layouts[slide.layout] : undefined;
  if (!layout) throw new Error("This slide has no layout.");
  const id = stringArg(elementId, "placeholder id");
  const placeholder = layout.elements.find((element) => element.id === id && element.placeholder);
  if (!placeholder) throw new Error(`Unknown placeholder: ${id}`);
  if (placeholder.type === "chart") throw new Error("Chart placeholders cannot be filled with setSlot.");
  if (patch === null) {
    delete slide.slots[id];
    return { id };
  }
  const value = object(patch, "setSlot");
  const unknown = Object.keys(value).filter((key) => key !== "markdown" && key !== "src" && key !== "storage");
  if (unknown.length) throw new Error(`Unknown setSlot field: ${unknown.join(", ")}.`);
  if ("storage" in value && value.storage !== null && value.storage !== "linked" && value.storage !== "embedded") {
    throw new Error("storage must be embedded or linked.");
  }
  const slot = { ...slide.slots[id] };
  if ("markdown" in value) {
    if (value.markdown === null) delete slot.markdown;
    else if (typeof value.markdown === "string") slot.markdown = value.markdown;
    else throw new Error("setSlot markdown must be a string or null.");
  }
  if ("src" in value) {
    if (value.src === null) {
      delete slot.src;
      delete slot.storage;
    } else if (typeof value.src === "string" && value.src) {
      if (value.src !== PLACEHOLDER_SRC && value.storage !== "linked" && value.storage !== "embedded") {
        throw new Error("setSlot storage is required unless src is \"placeholder\".");
      }
      slot.src = value.src;
      if (value.storage === "linked" || value.storage === "embedded") slot.storage = value.storage;
    } else throw new Error("setSlot src must be a non-empty string or null.");
  } else if (value.storage === null) delete slot.storage;
  else if (value.storage === "linked" || value.storage === "embedded") slot.storage = value.storage;
  if (slot.markdown === undefined && slot.src === undefined && slot.storage === undefined) delete slide.slots[id];
  else slide.slots[id] = slot;
  return { id };
}

function readBackgroundImage(value: unknown): { src: string; storage: Storage } {
  const image = object(value, "backgroundImage");
  const unknown = Object.keys(image).filter((key) => key !== "src" && key !== "storage");
  if (unknown.length) throw new Error(`Unknown backgroundImage field: ${unknown.join(", ")}.`);
  if (typeof image.src !== "string" || !image.src) throw new Error("backgroundImage.src must be a non-empty string.");
  if (image.src !== PLACEHOLDER_SRC && image.storage !== "embedded" && image.storage !== "linked") {
    throw new Error("backgroundImage.storage is required unless src is \"placeholder\".");
  }
  return { src: image.src, storage: image.storage === "linked" ? "linked" : "embedded" };
}

function viewSlide(deck: Deck, slide: Slide) {
  return {
    id: slide.id,
    index: deck.slides.findIndex((item) => item.id === slide.id) + 1,
    title: slide.title,
    orientation: slide.orientation,
    notes: slide.notes,
    hidden: slide.hidden,
    bibliography: slide.bibliography,
    layout: slide.layout ?? "",
    transition: slide.transition,
    advance: slide.advance,
    advanceDelayMs: slide.advanceDelayMs,
    timeline: slide.timeline,
    animationGroups: slide.animationGroups,
    morphStates: slide.morphStates.map((state, index) => ({ index, id: state.id, poses: state.poses })),
    elements: slide.elements.map(viewElement)
  };
}

function viewElement(element: SlideElement) {
  const common = { id: element.id, name: element.name ?? "", type: element.type, x: element.x, y: element.y, width: element.width, height: element.height, z: element.z, hidden: element.hidden, parentId: element.parentId ?? "" };
  if (element.type === "text") {
    const preview = element.markdown.length > 800 ? `${element.markdown.slice(0, 800)}…` : undefined;
    return { ...common, markdown: element.markdown, ...(preview === undefined ? {} : { preview }), placeholder: element.placeholder?.role ?? "" };
  }
  if (element.type === "shape") return { ...common, shape: element.shape, fill: element.fill };
  if (element.type === "image" || element.type === "video" || element.type === "audio") return { ...common, src: element.src, storage: element.storage };
  if (element.type === "table") return { ...common, rows: element.rows, columns: element.columns };
  if (element.type === "vector") return { ...common, kind: element.kind, markerEnd: element.markerEnd };
  if (element.type === "group") return common;
  if (element.type === "component") return { ...common, componentId: element.componentId };
  if (element.type === "chart") return { ...common, chart: element.chart, categories: element.categories, series: element.series.map((series) => series.name) };
  if (element.type === "mermaid") return { ...common, source: element.source, background: element.background, foreground: element.foreground, accent: element.accent };
  if (element.type === "html") {
    const preview = element.html.length > 800 ? `${element.html.slice(0, 800)}…` : undefined;
    return { ...common, html: element.html, ...(preview === undefined ? {} : { preview }) };
  }
  if (element.type === "counter") return { ...common, value: element.value, from: element.from, to: element.to, step: element.step, stages: element.stages, curve: element.curve, motion: element.motion, bindMorph: element.bindMorph };
  if (element.type === "manim") return { ...common, output: element.output, scene: element.scene ?? "" };
  return common;
}

function assignChrome(target: Deck["header"], patch: Record<string, unknown>) {
  Object.assign(target, pick(patch, ["enabled", "text", "color", "fontSize", "align", "x", "y", "width", "height"]));
  return { enabled: target.enabled, text: target.text };
}

function resolveSlide(deck: Deck, ref: unknown): Slide {
  return deck.slides[indexOf(deck, ref)]!;
}

function indexOf(deck: Deck, ref: unknown): number {
  if (typeof ref === "number" && Number.isInteger(ref)) {
    if (ref < 1 || ref > deck.slides.length) throw new Error(`Slide index ${ref} is out of range.`);
    return ref - 1;
  }
  if (typeof ref === "string" && ref) {
    const index = deck.slides.findIndex((slide) => slide.id === ref);
    if (index < 0) throw new Error(`Unknown slide ID: ${ref}`);
    return index;
  }
  throw new Error("A slide reference must be an id or a 1-based index.");
}

function validate(draft: Deck, deckPath: string | undefined): Deck {
  const parsed = parseDeckText(JSON.stringify(draft));
  if (!parsed.ok) throw new Error(parsed.message);
  if (deckPath) assertDeckMediaPaths(parsed.deck, deckPath);
  return parsed.deck;
}

function assertDeckMediaPaths(deck: Deck, deckPath: string): void {
  if (deck.bibliography.file.trim()) assertReference(deckPath, deck.bibliography.file, deck.bibliography.storage);
  for (const layout of Object.values(deck.layouts)) {
    if (layout.backgroundImage) assertReference(deckPath, layout.backgroundImage.src, layout.backgroundImage.storage);
    for (const element of layout.elements) assertElementPaths(deckPath, element);
  }
  for (const component of Object.values(deck.components)) {
    for (const element of component.elements) assertElementPaths(deckPath, element);
  }
  for (const slide of deck.slides) {
    if (slide.backgroundImage) assertReference(deckPath, slide.backgroundImage.src, slide.backgroundImage.storage);
    const layout = slide.layout ? deck.layouts[slide.layout] : undefined;
    for (const [slotId, slot] of Object.entries(slide.slots)) {
      if (!slot.src) continue;
      const host = layout?.elements.find((element) => element.id === slotId);
      const storage = slot.storage ?? (host && (host.type === "image" || host.type === "video") ? host.storage : undefined);
      if (storage) assertReference(deckPath, slot.src, storage);
      else assertLinkedRelative(slot.src);
    }
    for (const element of slide.elements) assertElementPaths(deckPath, element);
  }
}

function assertElementPaths(deckPath: string, element: SlideElement): void {
  if (element.type === "image" || element.type === "video" || element.type === "audio") {
    assertReference(deckPath, element.src, element.storage);
    if (element.type === "video" && element.poster) assertReference(deckPath, element.poster, element.posterStorage);
  }
  if (element.type === "manim" && element.outputMedia) assertReference(deckPath, element.outputMedia.src, element.outputMedia.storage);
  if (element.type === "chart" && element.sheet?.source) assertReference(deckPath, element.sheet.source.src, element.sheet.source.storage);
}

function assertReference(deckPath: string, reference: string, storage: Storage): void {
  if (storage === "embedded") resolveAssetPath(deckPath, reference);
  else assertLinkedRelative(reference);
}

function assertLinkedRelative(reference: string): void {
  const normalized = normalizeAssetReference(reference);
  if (!normalized || normalized.startsWith("/") || /^[a-z]:\//i.test(normalized) || normalized.includes("\0")) {
    throw new Error("Linked media path must be relative");
  }
}

function cloneDeck(deck: Deck): Deck {
  return deckSchema.parse(structuredClone(deck));
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    result[key] = item;
  }
  return result;
}

function assignKnown(current: unknown, patch: unknown, keys: readonly string[], label: string, stripUnknown: boolean): Record<string, unknown> {
  const incoming = object(patch, label);
  if (!stripUnknown) {
    const unknown = Object.keys(incoming).filter((key) => !keys.includes(key));
    if (unknown.length) throw new Error(`Unknown ${label} field: ${unknown.join(", ")}.`);
  }
  const next: Record<string, unknown> = {};
  if (current && typeof current === "object" && !Array.isArray(current)) Object.assign(next, current);
  for (const key of keys) if (incoming[key] !== undefined) next[key] = incoming[key];
  return next;
}

function knownFields(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (value === undefined) return {};
  return assignKnown(undefined, value, keys, label, true);
}

function pick(source: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of keys) if (key in source) result[key] = source[key];
  return result;
}

function stringArg(value: unknown, label: string): string {
  if (typeof value !== "string" || !value) throw new Error(`${label} must be a string.`);
  return value;
}

function positiveInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) throw new Error(`${label} must be a positive integer.`);
  return value;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function nextZ(siblings: readonly { z: number }[]): number {
  let max = -1;
  for (const sibling of siblings) if (sibling.z > max) max = sibling.z;
  return max + 1;
}

function mediaStorage(value: unknown): Storage {
  if (value === undefined) return "embedded";
  if (value === "embedded" || value === "linked") return value;
  throw new Error("storage must be embedded or linked.");
}
