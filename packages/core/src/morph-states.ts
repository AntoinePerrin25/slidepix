import type { Slide, SlideElement } from "./schema.js";

export type MorphPose = {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  value?: number;
  audioPlay?: boolean;
};

export type MorphState = Slide["morphStates"][number];

export function captureMorphPose(element: Pick<SlideElement, "x" | "y" | "width" | "height" | "rotation" | "opacity"> & { type?: SlideElement["type"]; value?: number; audioPlay?: boolean }, previous?: MorphPose): MorphPose {
  const pose: MorphPose = {
    x: element.x,
    y: element.y,
    width: element.width,
    height: element.height,
    rotation: element.rotation,
    opacity: element.opacity
  };
  if (element.type === "counter" && typeof element.value === "number") pose.value = element.value;
  if (element.type === "audio") pose.audioPlay = typeof element.audioPlay === "boolean" ? element.audioPlay : previous?.audioPlay ?? false;
  return pose;
}

export function captureMorphPoses(elements: readonly SlideElement[], previous?: Record<string, MorphPose>): Record<string, MorphPose> {
  return Object.fromEntries(elements.map((element) => [element.id, captureMorphPose(element, previous?.[element.id])]));
}

export function applyMorphPose(element: SlideElement, pose: MorphPose | undefined): void {
  if (!pose) return;
  element.x = pose.x;
  element.y = pose.y;
  element.width = pose.width;
  element.height = pose.height;
  element.rotation = pose.rotation;
  element.opacity = pose.opacity;
  if (element.type === "counter" && pose.value !== undefined) element.value = pose.value;
}

export function applyMorphPoses(elements: SlideElement[], poses: Record<string, MorphPose> | undefined): void {
  if (!poses) return;
  for (const element of elements) applyMorphPose(element, poses[element.id]);
}

export function morphStateCount(slide: Pick<Slide, "morphStates">): number {
  return Math.max(1, slide.morphStates.length);
}

export function ensureMorphStates(slide: Slide): void {
  if (slide.morphStates.length) {
    syncMissingPoses(slide);
    return;
  }
  slide.morphStates = [{ id: crypto.randomUUID(), poses: captureMorphPoses(slide.elements) }];
}

export function syncMorphState(slide: Slide, index: number): void {
  if (!slide.morphStates.length) return;
  const state = slide.morphStates[clampState(slide, index)];
  if (!state) return;
  state.poses = captureMorphPoses(slide.elements, state.poses);
}

export function applyMorphState(slide: Slide, index: number): void {
  if (!slide.morphStates.length) return;
  applyMorphPoses(slide.elements, slide.morphStates[clampState(slide, index)]?.poses);
}

export function showMorphState(slide: Slide, fromIndex: number, toIndex: number): void {
  if (!slide.morphStates.length) return;
  syncMorphState(slide, fromIndex);
  applyMorphState(slide, toIndex);
}

export function addMorphState(slide: Slide, fromIndex: number): number {
  ensureMorphStates(slide);
  syncMorphState(slide, fromIndex);
  slide.morphStates.push({ id: crypto.randomUUID(), poses: captureMorphPoses(slide.elements, slide.morphStates[fromIndex]?.poses) });
  return slide.morphStates.length - 1;
}

export function removeMorphState(slide: Slide, index: number, showingIndex: number): number {
  if (slide.morphStates.length <= 1) return 0;
  const removed = clampState(slide, index);
  slide.morphStates.splice(removed, 1);
  for (const step of slide.timeline) {
    if (step.effect !== "morph" || step.morphTo === undefined) continue;
    if (step.morphTo === removed) step.morphTo = Math.max(0, removed - 1);
    else if (step.morphTo > removed) step.morphTo -= 1;
  }
  const nextShowing = showingIndex > removed ? showingIndex - 1 : showingIndex === removed ? Math.max(0, removed - 1) : showingIndex;
  applyMorphState(slide, nextShowing);
  return nextShowing;
}

export function persistMorphSlide(slide: Slide, showingIndex: number): void {
  if (!slide.morphStates.length) return;
  syncMorphState(slide, showingIndex);
  applyMorphState(slide, 0);
}

export function restoreMorphSlide(slide: Slide, showingIndex: number): void {
  applyMorphState(slide, showingIndex);
}

export function persistDeckMorphStates(deck: { slides: Slide[] }, showing: Record<string, number>): void {
  for (const slide of deck.slides) persistMorphSlide(slide, showing[slide.id] ?? 0);
}

export function restoreDeckMorphStates(deck: { slides: Slide[] }, showing: Record<string, number>): void {
  for (const slide of deck.slides) restoreMorphSlide(slide, showing[slide.id] ?? 0);
}

export function slideAtMorphState(slide: Slide, index: number): Slide {
  if (!slide.morphStates.length || index === 0) return slide;
  const next = structuredClone(slide);
  applyMorphState(next, index);
  return next;
}

function clampState(slide: Pick<Slide, "morphStates">, index: number): number {
  return Math.min(Math.max(0, index), Math.max(0, slide.morphStates.length - 1));
}

function syncMissingPoses(slide: Slide): void {
  for (const state of slide.morphStates) {
    for (const element of slide.elements) {
      if (!state.poses[element.id]) state.poses[element.id] = captureMorphPose(element);
    }
    for (const id of Object.keys(state.poses)) {
      if (!slide.elements.some((element) => element.id === id)) delete state.poses[id];
    }
  }
}
