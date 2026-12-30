import type { MorphState } from "./morph-states.js";
import type { AnimationStep, CounterElement, Slide } from "./schema.js";

export type CounterCurve = CounterElement["curve"];
export type CounterMotion = CounterElement["motion"];

export type CounterFormatSpec = {
  decimals: number;
  width: number;
  zeroPad: boolean;
};

export type CounterLayout = {
  prefix: string;
  suffix: string;
  body: string;
  text: string;
  decimals: number;
  width: number;
  zeroPad: boolean;
};

const FORMAT_PATTERN = /^%(?<zero>0)?(?<width>\d{1,2})?(?:\.(?<decimals>\d))?[df]$/;

export function parseCounterFormat(format: string, decimals: number): CounterFormatSpec | undefined {
  const match = FORMAT_PATTERN.exec(format.trim());
  if (!match?.groups) return undefined;
  const places = match.groups.decimals !== undefined ? Number(match.groups.decimals) : decimals;
  return {
    decimals: Math.max(0, Math.min(6, Math.round(places))),
    width: match.groups.width ? Number(match.groups.width) : 0,
    zeroPad: Boolean(match.groups.zero)
  };
}

export function counterDecimals(element: Pick<CounterElement, "decimals" | "format">): number {
  return parseCounterFormat(element.format, element.decimals)?.decimals ?? Math.max(0, Math.min(6, Math.round(element.decimals)));
}

export function counterPadWidth(element: Pick<CounterElement, "decimals" | "format" | "from" | "to" | "value" | "stages">): number {
  const spec = parseCounterFormat(element.format, element.decimals);
  if (spec?.width) return spec.width;
  const decimals = spec?.decimals ?? Math.max(0, Math.min(6, Math.round(element.decimals)));
  const values = [element.value, element.from, element.to, ...element.stages];
  return Math.max(1, ...values.map((value) => formatCounterBody(value, decimals, 0, false).length));
}

export function formatCounterBody(value: number, decimals: number, width: number, zeroPad: boolean): string {
  const places = Math.max(0, Math.min(6, Math.round(decimals)));
  const rounded = Number(value.toFixed(places));
  const raw = rounded.toFixed(places);
  if (width <= raw.length) return raw;
  if (!zeroPad) return raw.padStart(width, " ");
  if (raw.startsWith("-")) return `-${raw.slice(1).padStart(width - 1, "0")}`;
  return raw.padStart(width, "0");
}

export function counterLayout(element: Pick<CounterElement, "decimals" | "prefix" | "suffix" | "format" | "from" | "to" | "value" | "stages">, value = element.value): CounterLayout {
  const spec = parseCounterFormat(element.format, element.decimals);
  const decimals = spec?.decimals ?? Math.max(0, Math.min(6, Math.round(element.decimals)));
  const width = spec?.width || counterPadWidth({ ...element, decimals, format: element.format });
  const zeroPad = Boolean(spec?.zeroPad);
  const body = formatCounterBody(value, decimals, width, zeroPad);
  return {
    prefix: element.prefix,
    suffix: element.suffix,
    body,
    text: `${element.prefix}${body}${element.suffix}`,
    decimals,
    width,
    zeroPad
  };
}

export function formatCounter(value: number, decimals: number, prefix = "", suffix = "", format = ""): string {
  const spec = parseCounterFormat(format, decimals);
  const places = spec?.decimals ?? Math.max(0, Math.min(6, Math.round(decimals)));
  const body = formatCounterBody(value, places, spec?.width ?? 0, Boolean(spec?.zeroPad));
  return `${prefix}${body}${suffix}`;
}

export function formatCounterElement(element: Pick<CounterElement, "decimals" | "prefix" | "suffix" | "format" | "value">, value = element.value): string {
  return formatCounter(value, element.decimals, element.prefix, element.suffix, element.format);
}

export function counterMarkup(element: Pick<CounterElement, "decimals" | "prefix" | "suffix" | "format" | "from" | "to" | "value" | "stages">, value = element.value): string {
  const layout = counterLayout(element, value);
  const digits = [...layout.body].map((character) => counterGlyphMarkup(character, layout.zeroPad)).join("");
  const prefix = layout.prefix ? `<span class="slidepix-counter-affix">${escapeCounterText(layout.prefix)}</span>` : "";
  const suffix = layout.suffix ? `<span class="slidepix-counter-affix">${escapeCounterText(layout.suffix)}</span>` : "";
  return `${prefix}${digits}${suffix}`;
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
    const pose = slide.morphStates[step.morphTo ?? 1]?.poses[element.id];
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

/** How many presentation clicks a count step consumes before the counter reaches its end. */
export function countPlayCount(element: CounterElement, step: Pick<AnimationStep, "countMode" | "countBy" | "countTo" | "morphTo">): number {
  const mode = step.countMode ?? (element.bindMorph ? "state" : element.stages.length ? "stages" : "step");
  if (mode === "to" || mode === "state") return 1;
  if (mode === "stages") {
    const stages = element.stages.length ? element.stages : [element.from, element.to];
    const start = stages.findIndex((stage) => stage === element.from);
    return Math.max(1, stages.length - 1 - Math.max(0, start < 0 ? 0 : start));
  }
  const delta = Math.abs(step.countBy ?? element.step) || 1;
  return Math.max(1, Math.ceil(Math.abs(element.to - element.from) / delta));
}

export function countRepeatsClicks(element: CounterElement, step: Pick<AnimationStep, "countMode" | "countBy" | "countTo" | "morphTo">): boolean {
  return countPlayCount(element, step) > 1;
}

function counterGlyphMarkup(character: string, zeroPad: boolean): string {
  if (character === " ") return `<span class="slidepix-counter-digit is-pad">0</span>`;
  if (character === "." || character === "-") return `<span class="slidepix-counter-mark">${character}</span>`;
  return `<span class="slidepix-counter-digit">${zeroPad || character !== " " ? escapeCounterText(character) : "0"}</span>`;
}

function escapeCounterText(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character] ?? character);
}
