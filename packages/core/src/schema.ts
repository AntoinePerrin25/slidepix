import { z } from "zod";
import { CHICAGO_CITATION_FORMAT, CHICAGO_INLINE_FORMAT } from "./bibliography.js";
import { parentCycle, reidentifyElements } from "./groups.js";
import { isSafePath, isSafeSvg } from "./vector.js";

export const CURRENT_SCHEMA_VERSION = 1 as const;

const finite = z.number().finite();
const nonNegative = finite.nonnegative();
const color = z.string().min(1);

export const transitionTypeSchema = z.enum([
  "none",
  "fade",
  "slide-left",
  "slide-right",
  "slide-up",
  "slide-down",
  "morph"
]);

export const transitionSchema = z.object({
  type: transitionTypeSchema.default("none"),
  durationMs: z.number().int().min(0).max(10_000).default(500),
  easing: z.string().default("ease-in-out")
});

function chromeBoxSchema(x: number, y: number, width: number, height: number) {
  return z.object({
    x: finite.default(x),
    y: finite.default(y),
    width: nonNegative.default(width),
    height: nonNegative.default(height)
  }).default({ x, y, width, height });
}

function chromeTextSchema(y: number) {
  return z.object({
    enabled: z.boolean().default(false),
    text: z.string().default(""),
    color: color.default("#64748b"),
    fontSize: nonNegative.default(28),
    align: z.enum(["left", "center", "right"]).default("left"),
    x: finite.default(64),
    y: finite.default(y),
    width: nonNegative.default(1400),
    height: nonNegative.default(48)
  }).default({
    enabled: false,
    text: "",
    color: "#64748b",
    fontSize: 28,
    align: "left" as const,
    x: 64,
    y,
    width: 1400,
    height: 48
  });
}

const baseElementSchema = z.object({
  id: z.string().min(1),
  morphKey: z.string().min(1),
  x: finite,
  y: finite,
  width: nonNegative,
  height: nonNegative,
  rotation: finite.default(0),
  opacity: finite.min(0).max(1).default(1),
  z: z.number().int().default(0),
  locked: z.boolean().default(false),
  hidden: z.boolean().default(false),
  name: z.string().optional(),
  alt: z.string().optional(),
  parentId: z.string().min(1).optional(),
  placeholder: z.object({
    role: z.enum(["title", "subtitle", "body", "content", "image", "chart"]),
    prompt: z.string().max(200).default("Edit")
  }).optional()
});

export const textElementSchema = baseElementSchema.extend({
  type: z.literal("text"),
  markdown: z.string(),
  style: z.object({
    fontFamily: z.string().default("system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"),
    fontSize: nonNegative.default(48),
    fontWeight: z.union([z.string(), z.number()]).default(400),
    color: color.default("#111827"),
    textAlign: z.enum(["left", "center", "right"]).default("left"),
    verticalAlign: z.enum(["top", "middle", "bottom"]).default("top"),
    lineHeight: finite.positive().default(1.2),
    padding: nonNegative.default(8)
  })
});

export const cropSchema = z.object({
  x: finite.min(0).max(1).default(0),
  y: finite.min(0).max(1).default(0),
  width: finite.positive().max(1).default(1),
  height: finite.positive().max(1).default(1)
});

export const borderSchema = z.object({
  width: nonNegative.default(0),
  color: color.default("transparent")
});

export const shadowSchema = z.object({
  enabled: z.boolean().default(false),
  color: color.default("#00000040"),
  offsetX: finite.default(0),
  offsetY: finite.default(12),
  blur: nonNegative.default(24)
});

export const mediaStorageSchema = z.enum(["embedded", "linked"]);

export const slideBackgroundImageSchema = z.object({
  src: z.string().min(1),
  storage: mediaStorageSchema.default("embedded")
});

const mediaAspectFields = {
  lockAspectRatio: z.boolean().default(true),
  aspectRatio: z.number().positive().optional()
};

const videoPlaybackSchema = z.object({
  mode: z.enum(["autoplay", "manual"]).default("manual"),
  muted: z.boolean().default(false),
  loop: z.boolean().default(false),
  controls: z.boolean().default(true)
});

const audioPlaybackSchema = videoPlaybackSchema.extend({
  display: z.enum(["controls", "icon", "hidden"]).default("controls")
});

export const imageElementSchema = baseElementSchema.extend({
  type: z.literal("image"),
  src: z.string().min(1),
  storage: mediaStorageSchema.default("embedded"),
  crop: cropSchema.default({ x: 0, y: 0, width: 1, height: 1 }),
  borderRadius: nonNegative.default(0),
  edgeFade: nonNegative.default(0),
  border: borderSchema.default({ width: 0, color: "transparent" }),
  ...mediaAspectFields
});

export const videoElementSchema = baseElementSchema.extend({
  type: z.literal("video"),
  src: z.string().min(1),
  storage: mediaStorageSchema.default("embedded"),
  poster: z.string().optional(),
  posterStorage: mediaStorageSchema.default("embedded"),
  borderRadius: nonNegative.default(0),
  ...mediaAspectFields,
  playback: videoPlaybackSchema.default({ mode: "manual", muted: false, loop: false, controls: true })
});

export const audioElementSchema = baseElementSchema.extend({
  type: z.literal("audio"),
  src: z.string().min(1),
  storage: mediaStorageSchema.default("embedded"),
  playback: audioPlaybackSchema.default({ mode: "manual", muted: false, loop: false, controls: true, display: "controls" })
});

export const htmlElementSchema = baseElementSchema.extend({
  type: z.literal("html"),
  html: z.string().max(200_000).default("")
});

export const manimQualitySchema = z.enum(["low", "medium", "high", "production"]);

export const manimOrientationSchema = z.enum(["horizontal", "vertical"]);

export const manimOutputMediaSchema = z.object({
  src: z.string().min(1),
  storage: z.literal("embedded")
});

export const manimElementSchema = baseElementSchema.extend({
  type: z.literal("manim"),
  script: z.string().min(1).optional(),
  scene: z.string().min(1).optional(),
  output: z.enum(["image", "video"]).default("image"),
  orientation: manimOrientationSchema.default("horizontal"),
  quality: manimQualitySchema.default("medium"),
  transparent: z.boolean().default(false),
  outputMedia: manimOutputMediaSchema.optional(),
  ...mediaAspectFields,
  playback: videoPlaybackSchema.default({
    mode: "manual",
    muted: false,
    loop: false,
    controls: true
  })
});

export const shapeElementSchema = baseElementSchema.extend({
  type: z.literal("shape"),
  shape: z.enum(["rectangle", "ellipse", "triangle"]),
  fill: color.default("#2563eb"),
  stroke: color.default("transparent"),
  strokeWidth: nonNegative.default(0),
  borderRadius: nonNegative.default(0),
  shadow: shadowSchema.default({ enabled: false, color: "#00000040", offsetX: 0, offsetY: 12, blur: 24 })
});

export const tableElementSchema = baseElementSchema.extend({
  type: z.literal("table"),
  rows: z.number().int().min(1).max(50).default(3),
  columns: z.number().int().min(1).max(20).default(3),
  cells: z.array(z.array(z.string())).default([]),
  headerRow: z.boolean().default(true),
  style: z.object({
    fontFamily: z.string().default("system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"),
    fontSize: nonNegative.default(30),
    fontWeight: z.union([z.string(), z.number()]).default(400),
    color: color.default("#111827"),
    headerFill: color.default("#e0e7ff"),
    cellFill: color.default("#ffffff"),
    borderColor: color.default("#94a3b8"),
    borderWidth: nonNegative.default(2),
    textAlign: z.enum(["left", "center", "right"]).default("left"),
    verticalAlign: z.enum(["top", "middle", "bottom"]).default("middle"),
    padding: nonNegative.default(10)
  }).default({
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif",
    fontSize: 30,
    fontWeight: 400,
    color: "#111827",
    headerFill: "#e0e7ff",
    cellFill: "#ffffff",
    borderColor: "#94a3b8",
    borderWidth: 2,
    textAlign: "left",
    verticalAlign: "middle",
    padding: 10
  })
});

const vectorAnchorSchema = z.object({
  x: finite.default(0),
  y: finite.default(0),
  elementId: z.string().min(1).optional(),
  anchor: z.enum(["center", "top", "right", "bottom", "left"]).default("center")
});

export const vectorElementSchema = baseElementSchema.extend({
  type: z.literal("vector"),
  kind: z.enum(["path", "connector", "svg"]),
  d: z.string().max(20_000).default(""),
  svg: z.string().max(100_000).default(""),
  fill: color.default("transparent"),
  stroke: color.default("#111827"),
  strokeWidth: nonNegative.default(4),
  markerStart: z.enum(["none", "arrow"]).default("none"),
  markerEnd: z.enum(["none", "arrow"]).default("none"),
  routing: z.enum(["straight", "elbow", "curve"]).default("straight"),
  /** Slide-space bend for an elbow corner or a curve pull. Straight connectors ignore it. */
  bend: z.object({ x: finite, y: finite }).optional(),
  from: vectorAnchorSchema.optional(),
  to: vectorAnchorSchema.optional()
});

export const groupElementSchema = baseElementSchema.extend({
  type: z.literal("group")
});

export const componentInstanceSchema = baseElementSchema.extend({
  type: z.literal("component"),
  componentId: z.string().min(1)
});

const chartSeriesSchema = z.object({
  name: z.string().max(80).default("Series"),
  values: z.array(finite).max(50).default([]),
  color: color.optional()
});

export const counterElementSchema = baseElementSchema.extend({
  type: z.literal("counter"),
  value: finite.default(0),
  from: finite.default(0),
  to: finite.default(100),
  step: finite.default(1),
  stages: z.array(finite).max(40).default([]),
  decimals: z.number().int().min(0).max(6).default(0),
  prefix: z.string().max(40).default(""),
  suffix: z.string().max(40).default(""),
  padWidth: z.number().int().min(0).max(12).default(0),
  padAlign: z.enum(["left", "center", "right"]).default("right"),
  padZero: z.boolean().default(false),
  curve: z.enum(["linear", "ease-in", "ease-out"]).default("linear"),
  motion: z.enum(["none", "pulse", "slide"]).default("pulse"),
  bindMorph: z.boolean().default(false),
  style: z.object({
    fontFamily: z.string().default("system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"),
    fontSize: nonNegative.default(72),
    fontWeight: z.union([z.string(), z.number()]).default(700),
    color: color.default("#111827"),
    textAlign: z.enum(["left", "center", "right"]).default("center")
  })
});

export const mermaidElementSchema = baseElementSchema.extend({
  type: z.literal("mermaid"),
  source: z.string().max(20_000).default("flowchart TD\n  Start --> Finish"),
  background: color.optional(),
  foreground: color.optional(),
  accent: color.optional()
});

export const chartElementSchema = baseElementSchema.extend({
  type: z.literal("chart"),
  chart: z.enum(["bar", "line", "area", "pie"]),
  categories: z.array(z.string().max(80)).max(50).default(["A", "B", "C", "D"]),
  series: z.array(chartSeriesSchema).min(1).max(8).default([{ name: "Series", values: [1, 2, 3] }]),
  legend: z.boolean().default(true),
  valueLabels: z.boolean().default(false),
  dataLink: z.object({
    elementId: z.string().min(1),
    roles: z.array(z.enum(["category", "series", "ignore"])).max(20).optional()
  }).optional(),
  sheet: z.object({
    headers: z.array(z.string().max(80)).min(1).max(12),
    roles: z.array(z.enum(["category", "series", "ignore"])).max(12),
    rows: z.array(z.array(z.string().max(400)).max(12)).max(50),
    source: z.object({ src: z.string().min(1), storage: mediaStorageSchema }).optional()
  }).optional()
});

export const elementSchema = z.discriminatedUnion("type", [
  textElementSchema,
  imageElementSchema,
  videoElementSchema,
  audioElementSchema,
  htmlElementSchema,
  manimElementSchema,
  shapeElementSchema,
  tableElementSchema,
  vectorElementSchema,
  groupElementSchema,
  componentInstanceSchema,
  chartElementSchema,
  mermaidElementSchema,
  counterElementSchema
]);

export const animationStepSchema = z.object({
  id: z.string().min(1),
  targetElementId: z.string().min(1),
  phase: z.enum(["entrance", "exit"]).default("entrance"),
  effect: z.enum(["appear", "fade", "fly", "morph", "pop", "count"]).default("fade"),
  trigger: z.enum(["onClick", "withPrevious", "afterPrevious"]).default("onClick"),
  direction: z.enum(["left", "right", "up", "down"]).optional(),
  morphTo: z.number().int().min(0).optional(),
  countMode: z.enum(["step", "stages", "state", "to"]).optional(),
  countBy: finite.optional(),
  countTo: finite.optional(),
  countStage: z.number().int().min(0).optional(),
  countCurve: z.enum(["linear", "ease-in", "ease-out"]).optional(),
  countMotion: z.enum(["none", "pulse", "slide"]).optional(),
  delayMs: z.number().int().min(0).max(60_000).default(0),
  durationMs: z.number().int().min(0).max(60_000).default(500),
  easing: z.string().default("ease-out"),
  groupId: z.string().min(1).optional()
});

export const morphPoseSchema = z.object({
  x: finite,
  y: finite,
  width: nonNegative,
  height: nonNegative,
  rotation: finite.default(0),
  opacity: finite.min(0).max(1).default(1),
  value: finite.optional(),
  audioPlay: z.boolean().optional()
});

export const morphStateSchema = z.object({
  id: z.string().min(1),
  poses: z.record(z.string(), morphPoseSchema).default({})
});

export const animationGroupSchema = z.object({
  id: z.string().min(1),
  mode: z.enum(["together", "chain"]).default("together"),
  start: z.enum(["click", "together", "chain"]).default("click"),
  at: z.number().int().min(0).default(0)
});

export const slideSchema = z.object({
  id: z.string().min(1),
  title: z.string().default("Untitled slide"),
  layout: z.string().optional(),
  background: color.optional(),
  backgroundImage: slideBackgroundImageSchema.optional(),
  notes: z.string().default(""),
  hidden: z.boolean().default(false),
  bibliography: z.boolean().default(false),
  hidePageNumber: z.boolean().default(false),
  orientation: z.enum(["landscape", "portrait"]).default("landscape"),
  advance: z.enum(["click", "afterPrevious"]).default("click"),
  advanceDelayMs: z.number().int().min(0).max(60_000).default(0),
  transition: transitionSchema.default({ type: "none", durationMs: 500, easing: "ease-in-out" }),
  timeline: z.array(animationStepSchema).default([]),
  animationGroups: z.array(animationGroupSchema).default([]),
  morphStates: z.array(morphStateSchema).default([]),
  slots: z.record(z.string(), z.object({
    markdown: z.string().optional(),
    src: z.string().optional(),
    storage: mediaStorageSchema.optional()
  })).default({}),
  elements: z.array(elementSchema).default([])
});

export const deckSchema = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  id: z.string().min(1),
  metadata: z.object({
    title: z.string().default("Untitled deck"),
    author: z.string().default(""),
    description: z.string().default("")
  }),
  size: z.object({
    width: finite.positive().default(1920),
    height: finite.positive().default(1080)
  }),
  theme: z.object({
    background: color.default("#ffffff"),
    foreground: color.default("#111827"),
    accent: color.default("#2563eb"),
    fontFamily: z.string().default("system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif")
  }),
  pageNumbers: z.object({
    enabled: z.boolean().default(true),
    format: z.string().default("{n}"),
    color: color.default("#64748b"),
    fontSize: nonNegative.default(24),
    align: z.enum(["left", "center", "right"]).default("right"),
    x: finite.default(1520),
    y: finite.default(1012),
    width: nonNegative.default(368),
    height: nonNegative.default(48),
    progress: z.object({
      enabled: z.boolean().default(false),
      color: color.default("#2563eb"),
      thickness: nonNegative.default(8),
      x: finite.default(64),
      y: finite.default(1064),
      width: nonNegative.default(1792)
    }).default({ enabled: false, color: "#2563eb", thickness: 8, x: 64, y: 1064, width: 1792 })
  }),
  header: chromeTextSchema(28),
  footer: chromeTextSchema(1008),
  bibliography: z.object({
    file: z.string().default(""),
    storage: z.enum(["linked", "embedded"]).default("linked"),
    source: z.string().default(""),
    title: z.string().default("Bibliography"),
    format: z.string().default(CHICAGO_CITATION_FORMAT),
    citationFormat: z.string().default(CHICAGO_INLINE_FORMAT),
    indent: z.number().int().min(0).max(32).default(4),
    titleBox: chromeBoxSchema(72, 72, 1776, 88),
    listBox: chromeBoxSchema(72, 172, 1776, 836)
  }).default({
    file: "",
    storage: "linked",
    source: "",
    title: "Bibliography",
    format: CHICAGO_CITATION_FORMAT,
    citationFormat: CHICAGO_INLINE_FORMAT,
    indent: 4,
    titleBox: { x: 72, y: 72, width: 1776, height: 88 },
    listBox: { x: 72, y: 172, width: 1776, height: 836 }
  }),
  layouts: z.record(z.string(), z.object({
    name: z.string(),
    background: color.optional(),
    backgroundImage: slideBackgroundImageSchema.optional(),
    elements: z.array(elementSchema).default([])
  })).default({}),
  components: z.record(z.string(), z.object({
    name: z.string(),
    width: finite.positive().default(640),
    height: finite.positive().default(360),
    elements: z.array(elementSchema).default([])
  })).default({}),
  slides: z.array(slideSchema).min(1)
}).superRefine((deck, context) => {
  const slideIds = new Set<string>();
  const elementIds = new Set<string>();
  const animationIds = new Set<string>();

  deck.slides.forEach((slide, slideIndex) => {
    if (slideIds.has(slide.id)) {
      context.addIssue({ code: "custom", path: ["slides", slideIndex, "id"], message: `Duplicate slide id: ${slide.id}` });
    }
    slideIds.add(slide.id);

    if (slide.layout && !Object.hasOwn(deck.layouts, slide.layout)) {
      context.addIssue({ code: "custom", path: ["slides", slideIndex, "layout"], message: `Unknown layout: ${slide.layout}` });
    }

    const groupIds = new Set<string>();
    slide.animationGroups.forEach((group, groupIndex) => {
      if (groupIds.has(group.id)) {
        context.addIssue({ code: "custom", path: ["slides", slideIndex, "animationGroups", groupIndex, "id"], message: `Duplicate animation group id: ${group.id}` });
      }
      groupIds.add(group.id);
    });

    const slideElementIds = new Set<string>();
    checkOwnedElements(slide.elements, ["slides", slideIndex, "elements"], elementIds, context, {
      allowComponents: true,
      componentIds: new Set(Object.keys(deck.components))
    });
    for (const element of slide.elements) slideElementIds.add(element.id);

    slide.timeline.forEach((step, stepIndex) => {
      if (animationIds.has(step.id)) {
        context.addIssue({ code: "custom", path: ["slides", slideIndex, "timeline", stepIndex, "id"], message: `Duplicate animation id: ${step.id}` });
      }
      animationIds.add(step.id);
      if (!slideElementIds.has(step.targetElementId)) {
        context.addIssue({ code: "custom", path: ["slides", slideIndex, "timeline", stepIndex, "targetElementId"], message: `Unknown animation target: ${step.targetElementId}` });
      }
      if (step.groupId && !groupIds.has(step.groupId)) {
        context.addIssue({ code: "custom", path: ["slides", slideIndex, "timeline", stepIndex, "groupId"], message: `Unknown animation group: ${step.groupId}` });
      }
      if (step.effect === "morph") {
        const morphTo = step.morphTo ?? 0;
        if (!slide.morphStates.length || morphTo >= slide.morphStates.length) {
          context.addIssue({ code: "custom", path: ["slides", slideIndex, "timeline", stepIndex, "morphTo"], message: `Unknown morph state: ${morphTo}` });
        }
      }
      if (step.effect === "count") {
        const target = slide.elements.find((element) => element.id === step.targetElementId);
        if (target && target.type !== "counter") {
          context.addIssue({ code: "custom", path: ["slides", slideIndex, "timeline", stepIndex, "targetElementId"], message: "A count animation must target a counter" });
        }
        if ((step.countMode ?? "state") === "state" && step.morphTo !== undefined && slide.morphStates.length && step.morphTo >= slide.morphStates.length) {
          context.addIssue({ code: "custom", path: ["slides", slideIndex, "timeline", stepIndex, "morphTo"], message: `Unknown morph state: ${step.morphTo}` });
        }
      }
    });
    const morphStateIds = new Set<string>();
    slide.morphStates.forEach((state, stateIndex) => {
      if (morphStateIds.has(state.id)) {
        context.addIssue({ code: "custom", path: ["slides", slideIndex, "morphStates", stateIndex, "id"], message: `Duplicate morph state id: ${state.id}` });
      }
      morphStateIds.add(state.id);
    });
  });

  for (const [layoutId, layout] of Object.entries(deck.layouts)) {
    checkOwnedElements(layout.elements, ["layouts", layoutId, "elements"], elementIds, context, {
      allowComponents: true,
      componentIds: new Set(Object.keys(deck.components))
    });
  }
  for (const [componentId, component] of Object.entries(deck.components)) {
    checkOwnedElements(component.elements, ["components", componentId, "elements"], elementIds, context, { allowComponents: false });
  }
});

function checkOwnedElements(
  elements: z.infer<typeof elementSchema>[],
  path: (string | number)[],
  elementIds: Set<string>,
  context: z.RefinementCtx,
  options: { allowComponents: boolean; componentIds?: ReadonlySet<string> }
): void {
  elements.forEach((element, index) => {
    if (elementIds.has(element.id)) {
      context.addIssue({ code: "custom", path: [...path, index, "id"], message: `Duplicate element id: ${element.id}` });
    }
    elementIds.add(element.id);
    if (element.type === "vector") {
      if (element.kind === "path" && element.d && !isSafePath(element.d)) {
        context.addIssue({ code: "custom", path: [...path, index, "d"], message: "Path data contains unsupported commands" });
      }
      if (element.kind === "svg" && element.svg && !isSafeSvg(element.svg)) {
        context.addIssue({ code: "custom", path: [...path, index, "svg"], message: "SVG contains unsupported markup" });
      }
      for (const end of ["from", "to"] as const) {
        const anchor = element[end];
        if (anchor?.elementId && !elements.some((item) => item.id === anchor.elementId && item.id !== element.id)) {
          context.addIssue({ code: "custom", path: [...path, index, end, "elementId"], message: `Unknown connector target: ${anchor.elementId}` });
        }
      }
    }
    if (element.type === "chart" && element.dataLink && !elements.some((item) => item.id === element.dataLink?.elementId && item.type === "table")) {
      context.addIssue({ code: "custom", path: [...path, index, "dataLink"], message: `Chart data link is not a table: ${element.dataLink.elementId}` });
    }
    if (element.type === "component") {
      if (!options.allowComponents) {
        context.addIssue({ code: "custom", path: [...path, index, "type"], message: "A component cannot contain another component" });
      } else if (options.componentIds && !options.componentIds.has(element.componentId)) {
        context.addIssue({ code: "custom", path: [...path, index, "componentId"], message: `Unknown component: ${element.componentId}` });
      }
    }
    if (!element.parentId) return;
    const parent = elements.find((item) => item.id === element.parentId);
    if (!parent || parent.type !== "group") {
      context.addIssue({ code: "custom", path: [...path, index, "parentId"], message: `Unknown group: ${element.parentId}` });
    } else if (parentCycle(elements, element.id)) {
      context.addIssue({ code: "custom", path: [...path, index, "parentId"], message: "Group parenting has a cycle" });
    }
  });
}

export type Deck = z.infer<typeof deckSchema>;
export type Slide = z.infer<typeof slideSchema>;
export type SlideElement = z.infer<typeof elementSchema>;

export function morphMatchToken(element: SlideElement, elements: readonly SlideElement[]): string {
  const name = element.name?.trim() ?? "";
  if (!name) return `id:${element.id}`;
  const matches = elements.filter((item) => !item.hidden && (item.name?.trim() ?? "") === name);
  return matches.length === 1 ? name : `id:${element.id}`;
}
export type TextElement = z.infer<typeof textElementSchema>;
export type ImageElement = z.infer<typeof imageElementSchema>;
export type VideoElement = z.infer<typeof videoElementSchema>;
export type AudioElement = z.infer<typeof audioElementSchema>;
export type HtmlElement = z.infer<typeof htmlElementSchema>;
export type ManimElement = z.infer<typeof manimElementSchema>;
export type ManimQuality = z.infer<typeof manimQualitySchema>;
export type ManimOrientation = z.infer<typeof manimOrientationSchema>;
export type ManimOutputMedia = z.infer<typeof manimOutputMediaSchema>;
export type ShapeElement = z.infer<typeof shapeElementSchema>;
export type TableElement = z.infer<typeof tableElementSchema>;
export type VectorElement = z.infer<typeof vectorElementSchema>;
export type GroupElement = z.infer<typeof groupElementSchema>;
export type ComponentInstanceElement = z.infer<typeof componentInstanceSchema>;
export type ChartElement = z.infer<typeof chartElementSchema>;
export type MermaidElement = z.infer<typeof mermaidElementSchema>;
export type CounterElement = z.infer<typeof counterElementSchema>;
export type MediaStorage = z.infer<typeof mediaStorageSchema>;
export type AnimationStep = z.infer<typeof animationStepSchema>;
export type Transition = z.infer<typeof transitionSchema>;
export type SlideBackgroundImage = z.infer<typeof slideBackgroundImageSchema>;

export type ParseDeckResult =
  | { ok: true; deck: Deck }
  | { ok: false; message: string; issues?: z.core.$ZodIssue[] };

function migrateCounterFormat(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const raw = { ...(value as Record<string, unknown>) };
  if (raw.type !== "counter") return raw;
  const format = typeof raw.format === "string" ? raw.format.trim() : "";
  const match = /^%(0)?(\d{1,2})?(?:\.(\d))?[df]$/.exec(format);
  if (match) {
    if (raw.padWidth == null && match[2]) raw.padWidth = Number(match[2]);
    if (raw.padZero == null) raw.padZero = Boolean(match[1]);
    if (raw.padAlign == null) raw.padAlign = "right";
    if (raw.decimals == null && match[3] != null) raw.decimals = Number(match[3]);
  }
  delete raw.format;
  return raw;
}

function migrateCountMotion(timeline: unknown, elements: unknown): unknown {
  if (!Array.isArray(timeline) || !Array.isArray(elements)) return timeline;
  const motions = new Map<string, unknown>();
  for (const element of elements) {
    if (!element || typeof element !== "object") continue;
    const raw = element as { id?: unknown; type?: unknown; motion?: unknown };
    if (raw.type === "counter" && typeof raw.id === "string") motions.set(raw.id, raw.motion);
  }
  return timeline.map((step) => {
    if (!step || typeof step !== "object") return step;
    const raw = step as { effect?: unknown; countMotion?: unknown; targetElementId?: unknown };
    if (raw.effect !== "count" || raw.countMotion !== "pulse" || typeof raw.targetElementId !== "string") return step;
    const motion = motions.get(raw.targetElementId);
    if (motion === "slide" || motion === "none") return { ...raw, countMotion: motion };
    return step;
  });
}

function migrateDeckCounters(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const deck = value as { slides?: unknown; layouts?: unknown; components?: unknown };
  const migrateElements = (elements: unknown) => Array.isArray(elements) ? elements.map(migrateCounterFormat) : elements;
  if (Array.isArray(deck.slides)) {
    deck.slides = deck.slides.map((slide) => {
      if (!slide || typeof slide !== "object") return slide;
      const raw = slide as { elements?: unknown; timeline?: unknown };
      const elements = migrateElements(raw.elements);
      return { ...raw, elements, timeline: migrateCountMotion(raw.timeline, elements) };
    });
  }
  for (const key of ["layouts", "components"] as const) {
    const collection = deck[key];
    if (!collection || typeof collection !== "object") continue;
    deck[key] = Object.fromEntries(Object.entries(collection as Record<string, unknown>).map(([id, item]) => [
      id,
      item && typeof item === "object" ? { ...item, elements: migrateElements((item as { elements?: unknown }).elements) } : item
    ]));
  }
  return deck;
}

export function parseDeckText(text: string): ParseDeckResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Invalid JSON" };
  }

  if (typeof value === "object" && value !== null && "schemaVersion" in value) {
    const version = (value as { schemaVersion?: unknown }).schemaVersion;
    if (typeof version === "number" && version > CURRENT_SCHEMA_VERSION) {
      return { ok: false, message: `This deck uses unsupported schema version ${version}.` };
    }
  }

  const parsed = deckSchema.safeParse(migrateDeckCounters(value));
  if (!parsed.success) {
    return {
      ok: false,
      message: parsed.error.issues.map((issue) => `${issue.path.join(".") || "deck"}: ${issue.message}`).join("\n"),
      issues: parsed.error.issues
    };
  }
  return { ok: true, deck: enforceDeckInvariants(parsed.data) };
}

export function serializeDeck(deck: Deck): string {
  return `${JSON.stringify(enforceDeckInvariants(deckSchema.parse(deck)), null, 2)}\n`;
}

export function heightForLockedAspect(width: number, aspectRatio: number): number {
  return Math.max(1, width / aspectRatio);
}

export function widthForLockedAspect(height: number, aspectRatio: number): number {
  return Math.max(1, height * aspectRatio);
}

export function fitLockedAspectBox(
  box: { x: number; y: number; width: number; height: number },
  aspectRatio: number,
  edges: { left?: boolean; right?: boolean; top?: boolean; bottom?: boolean }
): { x: number; y: number; width: number; height: number } {
  const horizontal = Boolean(edges.left || edges.right);
  const vertical = Boolean(edges.top || edges.bottom);
  if (horizontal || !vertical) {
    const height = heightForLockedAspect(box.width, aspectRatio);
    const y = edges.top && !edges.bottom ? box.y + box.height - height : box.y;
    return { ...box, y, height };
  }
  const width = widthForLockedAspect(box.height, aspectRatio);
  const x = edges.left && !edges.right ? box.x + box.width - width : box.x;
  return { ...box, x, width };
}

export function fitAspectBoxInSlide(
  box: { x: number; y: number; width: number; height: number },
  aspectRatio: number,
  slide: { width: number; height: number }
): { x: number; y: number; width: number; height: number } {
  const maxWidth = Math.max(1, slide.width);
  const maxHeight = Math.max(1, slide.height);
  let width = Math.min(Math.max(1, box.width), maxWidth);
  let height = heightForLockedAspect(width, aspectRatio);
  if (height > maxHeight) {
    height = maxHeight;
    width = Math.min(maxWidth, widthForLockedAspect(height, aspectRatio));
    height = heightForLockedAspect(width, aspectRatio);
  }
  const x = Math.min(Math.max(0, box.x), Math.max(0, maxWidth - width));
  const y = Math.min(Math.max(0, box.y), Math.max(0, maxHeight - height));
  return { x, y, width, height };
}

function enforceDeckInvariants(deck: Deck): Deck {
  return deck;
}

export function slideSize(
  size: { width: number; height: number },
  orientation: "landscape" | "portrait" = "landscape"
): { width: number; height: number } {
  if (orientation !== "portrait") return { width: size.width, height: size.height };
  return { width: size.height, height: size.width };
}

export function fitChromeBox<T extends { x: number; y: number; width: number; height: number }>(
  box: T,
  from: { width: number; height: number },
  to: { width: number; height: number }
): T {
  if (from.width === to.width && from.height === to.height) return box;
  const right = Math.max(0, from.width - box.x - box.width);
  const bottom = Math.max(0, from.height - box.y - box.height);
  const wide = box.width >= from.width * 0.5;
  const tall = box.height >= from.height * 0.5;
  let x = wide ? box.x : box.x + box.width / 2 >= from.width / 2 ? to.width - right - box.width : box.x;
  let y = tall ? box.y : box.y + box.height / 2 >= from.height / 2 ? to.height - bottom - box.height : box.y;
  let width = wide ? to.width - x - right : box.width;
  let height = tall ? to.height - y - bottom : box.height;
  if (x < 0) { width += x; x = 0; }
  if (y < 0) { height += y; y = 0; }
  width = Math.max(1, Math.min(width, to.width - x));
  height = Math.max(1, Math.min(height, to.height - y));
  return { ...box, x, y, width, height };
}

export function createDeck(title = "Untitled deck"): Deck {
  const id = crypto.randomUUID();
  const slideId = crypto.randomUUID();
  return deckSchema.parse({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id,
    metadata: { title, author: "", description: "" },
    size: { width: 1920, height: 1080 },
    theme: {
      background: "#ffffff",
      foreground: "#111827",
      accent: "#2563eb",
      fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    },
    pageNumbers: { enabled: true, color: "#64748b", fontSize: 24 },
    layouts: {},
    components: {},
    slides: [{
      id: slideId,
      title: "Title slide",
      notes: "",
      hidden: false,
      transition: { type: "none", durationMs: 500, easing: "ease-in-out" },
      timeline: [],
      morphStates: [],
      elements: [{
        id: crypto.randomUUID(),
        morphKey: crypto.randomUUID(),
        type: "text",
        x: 180,
        y: 360,
        width: 1560,
        height: 300,
        rotation: 0,
        opacity: 1,
        z: 0,
        locked: false,
        hidden: false,
        markdown: `# ${title}`,
        style: {
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif",
          fontSize: 72,
          fontWeight: 700,
          color: "#111827",
          textAlign: "center",
          verticalAlign: "middle",
          lineHeight: 1.1,
          padding: 8
        }
      }]
    }]
  });
}

export function duplicateSlide(slide: Slide): Slide {
  const elements = reidentifyElements(structuredClone(slide.elements), true);
  const ids = new Map(slide.elements.map((element, index) => [element.id, elements[index]!.id]));
  return {
    ...structuredClone(slide),
    id: crypto.randomUUID(),
    title: `${slide.title} copy`,
    elements,
    timeline: [],
    animationGroups: [],
    morphStates: slide.morphStates.map((state) => ({
      id: crypto.randomUUID(),
      poses: Object.fromEntries(Object.entries(state.poses).flatMap(([id, pose]) => {
        const next = ids.get(id);
        return next ? [[next, structuredClone(pose)]] : [];
      }))
    }))
  };
}

/** Copy one element onto later slides. Omit `every` to copy onto each later slide; otherwise copy every `every` slides, counting from the current one. `limit` stops after that many copies. */
export function duplicateElementOntoFollowingSlides(deck: Deck, slideId: string, elementId: string, every?: number, limit?: number): Deck {
  const index = deck.slides.findIndex((slide) => slide.id === slideId);
  const sourceSlide = index < 0 ? undefined : deck.slides[index];
  const source = sourceSlide?.elements.find((element) => element.id === elementId);
  if (!source || !sourceSlide) return deck;
  const step = every === undefined ? 1 : Math.floor(every);
  const cap = limit === undefined ? Number.POSITIVE_INFINITY : Math.floor(limit);
  if (step < 1 || cap < 1) return deck;
  const members = source.type === "group" ? collectGroupCopy(sourceSlide.elements, source.id) : [structuredClone(source)];
  let copied = 0;
  for (let offset = step; index + offset < deck.slides.length && copied < cap; offset += step, copied += 1) {
    deck.slides[index + offset]!.elements.push(...reidentifyElements(structuredClone(members), true));
  }
  return deck;
}

function collectGroupCopy(elements: readonly SlideElement[], id: string): SlideElement[] {
  const group = elements.find((element) => element.id === id);
  if (!group) return [];
  const children = elements.filter((element) => element.parentId === id);
  return [structuredClone(group), ...children.flatMap((child) => child.type === "group" ? collectGroupCopy(elements, child.id) : [structuredClone(child)])];
}
