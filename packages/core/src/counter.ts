import type { MorphState } from "./morph-states.js";
import type { AnimationStep, CounterElement, Slide } from "./schema.js";

export type CounterCurve = CounterElement["curve"];
export type CounterMotion = CounterElement["motion"];

export function formatCounter(value: number, decimals: number, prefix = "", suffix = ""): string {
  const places = Math.max(0, Math.min(6, Math.round(decimals)));
  const rounded = Number(value.toFixed(places));
  return `${prefix}${rounded.toFixed(places)}${suffix}`;
}

export function counterCurve(progress: number, curve: CounterCurve): number {
  const t = Math.min(1, Math.max(0, progress));
  if (curve === "ease-in") return t * t;
  if (curve === "ease-out") return 1 - (1 - t) * (1 - t);
  return t;
}

export function interpolateCounter(from: number, to: number, progress: number, curve: CounterCurve): number {
  return from + (to - from) * counterCurve(progress, curve);
}

export function counterTarget(element: CounterElement, step: Pick<AnimationStep, "countMode" | "countBy" | "countTo" | "countStage" | "morphTo">, slide: Pick<Slide, "morphStates">): number {
  const mode = step.countMode ?? (element.bindMorph ? "state" : element.stages.length ? "stages" : "step");
  if (mode === "to" && step.countTo !== undefined) return step.countTo;
  if (mode === "stages") {
    const stages = element.stages.length ? element.stages : [element.from, element.to];
    const index = Math.min(stages.length - 1, Math.max(0, step.countStage ?? nextStageIndex(stages, element.value)));
    return stages[index] ?? element.value;
  }
  if (mode === "state") {
    const pose = slide.morphStates[step.morphTo ?? 0]?.poses[element.id];
    if (pose?.value !== undefined) return pose.value;
    return element.to;
  }
  const delta = step.countBy ?? element.step;
  const next = element.value + delta;
  if (delta >= 0) return Math.min(element.to, next);
  return Math.max(element.to, next);
}

export function counterDigits(text: string): string[] {
  return [...text];
}

function nextStageIndex(stages: readonly number[], value: number): number {
  const current = stages.findIndex((stage) => stage === value);
  if (current < 0) return 0;
  return Math.min(stages.length - 1, current + 1);
}

export function morphCounterValue(states: readonly MorphState[], index: number, elementId: string): number | undefined {
  return states[index]?.poses[elementId]?.value;
}
