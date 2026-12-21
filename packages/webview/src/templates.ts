import { elementSchema, slideSize, type Deck, type Slide, type SlideElement } from "@slidepix/core";

export const templateReference = { width: 1920, height: 1080 };

const MARGIN_X = 80;
const MARGIN_TOP = 72;
const MARGIN_BOTTOM = 96;
const CONTENT_W = templateReference.width - MARGIN_X * 2;
const TITLE_H = 100;
const CONTENT_TOP = MARGIN_TOP + TITLE_H + 32;
const CONTENT_BOTTOM = templateReference.height - MARGIN_BOTTOM;
const CONTENT_H = CONTENT_BOTTOM - CONTENT_TOP;
const GAP = 32;

export type TemplateRegion = {
  name: string;
  role: "title" | "subtitle" | "body" | "image";
  prompt: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize?: number;
  fontWeight?: number;
  textAlign?: "left" | "center" | "right";
  verticalAlign?: "top" | "middle" | "bottom";
};

export type SlideTemplate = {
  id: string;
  name: string;
  description: string;
  regions: TemplateRegion[];
};

type Theme = Deck["theme"];
type Placed = { x: number; width: number };

function titleBand(prompt = "Add a title"): TemplateRegion {
  return { name: "title", role: "title", prompt, x: MARGIN_X, y: MARGIN_TOP, width: CONTENT_W, height: TITLE_H, fontSize: 60, fontWeight: 700, textAlign: "left", verticalAlign: "middle" };
}

function textRegion(name: string, prompt: string, box: { x: number; y: number; width: number; height: number }, fontSize = 32, textAlign: "left" | "center" | "right" = "left"): TemplateRegion {
  return { name, role: "body", prompt, ...box, fontSize, fontWeight: 400, textAlign, verticalAlign: "top" };
}

function imageRegion(name: string, prompt: string, box: { x: number; y: number; width: number; height: number }): TemplateRegion {
  return { name, role: "image", prompt, ...box };
}

function columns(count: number): Placed[] {
  const width = (CONTENT_W - GAP * (count - 1)) / count;
  return Array.from({ length: count }, (_, index) => ({ x: MARGIN_X + index * (width + GAP), width }));
}

function pair(leftShare: number): [Placed, Placed] {
  const left = (CONTENT_W - GAP) * leftShare;
  const right = CONTENT_W - GAP - left;
  return [{ x: MARGIN_X, width: left }, { x: MARGIN_X + left + GAP, width: right }];
}

const content = { y: CONTENT_TOP, height: CONTENT_H };
const [wide, narrow] = pair(0.58);
const [stack, aside] = pair(0.56);
const stackedHeight = (CONTENT_H - GAP) / 2;
const captionH = 100;
const pictureH = CONTENT_H - captionH - GAP;

export const slideTemplates: SlideTemplate[] = [
  {
    id: "title",
    name: "Title",
    description: "Centered title and subtitle",
    regions: [
      { name: "title", role: "title", prompt: "Add a title", x: 160, y: 340, width: 1600, height: 180, fontSize: 76, fontWeight: 700, textAlign: "center", verticalAlign: "middle" },
      { name: "subtitle", role: "subtitle", prompt: "Add a subtitle", x: 280, y: 548, width: 1360, height: 90, fontSize: 36, fontWeight: 400, textAlign: "center", verticalAlign: "middle" }
    ]
  },
  {
    id: "title-text",
    name: "Title and text",
    description: "A title with one text block",
    regions: [titleBand(), textRegion("body", "Add text", { x: MARGIN_X, width: CONTENT_W, ...content })]
  },
  {
    id: "title-image",
    name: "Title and image",
    description: "A title with a large picture",
    regions: [titleBand(), imageRegion("image", "Add an image", { x: MARGIN_X, width: CONTENT_W, ...content })]
  },
  {
    id: "image-text",
    name: "Image and text",
    description: "Picture on the left, text on the right",
    regions: [
      titleBand(),
      imageRegion("image", "Add an image", { ...wide, ...content }),
      textRegion("body", "Add text", { ...narrow, ...content })
    ]
  },
  {
    id: "text-image",
    name: "Text and image",
    description: "Text on the left, picture on the right",
    regions: [
      titleBand(),
      textRegion("body", "Add text", { x: MARGIN_X, width: narrow.width, ...content }),
      imageRegion("image", "Add an image", { x: MARGIN_X + narrow.width + GAP, width: wide.width, ...content })
    ]
  },
  {
    id: "two-images-text",
    name: "Two images and text",
    description: "Two pictures on the left, text on the right",
    regions: [
      titleBand(),
      imageRegion("image-top", "Add an image", { ...stack, y: CONTENT_TOP, height: stackedHeight }),
      imageRegion("image-bottom", "Add an image", { ...stack, y: CONTENT_TOP + stackedHeight + GAP, height: stackedHeight }),
      textRegion("body", "Add text", { ...aside, ...content })
    ]
  },
  {
    id: "two-images",
    name: "Two images",
    description: "Two pictures side by side",
    regions: [
      titleBand(),
      ...columns(2).map((column, index) => imageRegion(index === 0 ? "image-left" : "image-right", "Add an image", { ...column, ...content }))
    ]
  },
  {
    id: "image-caption",
    name: "Image and caption",
    description: "A picture with a title and a caption",
    regions: [
      titleBand(),
      imageRegion("image", "Add an image", { x: MARGIN_X, y: CONTENT_TOP, width: CONTENT_W, height: pictureH }),
      textRegion("caption", "Add a caption", { x: MARGIN_X, y: CONTENT_TOP + pictureH + GAP, width: CONTENT_W, height: captionH }, 28)
    ]
  },
  {
    id: "three-columns",
    name: "Three columns",
    description: "A title and three text columns",
    regions: [
      titleBand(),
      ...columns(3).map((column, index) => textRegion(`column-${index + 1}`, "Add text", { ...column, ...content }, 30))
    ]
  },
  {
    id: "comparison",
    name: "Comparison",
    description: "Two headed columns",
    regions: [
      titleBand("Compare"),
      ...columns(2).flatMap((column, index) => {
        const side = index === 0 ? "left" : "right";
        return [
          textRegion(`${side}-heading`, index === 0 ? "First point" : "Second point", { ...column, y: CONTENT_TOP, height: 72 }, 36),
          textRegion(`${side}-body`, "Add text", { ...column, y: CONTENT_TOP + 72 + 16, height: CONTENT_H - 72 - 16 }, 30)
        ];
      })
    ]
  },
  {
    id: "quote",
    name: "Quote",
    description: "A centered quotation",
    regions: [
      { name: "quote", role: "body", prompt: "Add a quote", x: 200, y: 300, width: 1520, height: 340, fontSize: 52, fontWeight: 500, textAlign: "center", verticalAlign: "middle" },
      { name: "attribution", role: "subtitle", prompt: "Attribution", x: 360, y: 668, width: 1200, height: 72, fontSize: 28, fontWeight: 400, textAlign: "center", verticalAlign: "middle" }
    ]
  },
  {
    id: "gallery",
    name: "Gallery",
    description: "Four pictures",
    regions: [
      titleBand(),
      ...[0, 1].flatMap((row) => columns(2).map((column, columnIndex) => imageRegion(
        `image-${row * 2 + columnIndex + 1}`,
        "Add an image",
        { ...column, y: CONTENT_TOP + row * (stackedHeight + GAP), height: stackedHeight }
      )))
    ]
  }
];

export function buildTemplateElements(template: SlideTemplate, theme: Theme, size: { width: number; height: number }, ids: () => string = () => crypto.randomUUID()): SlideElement[] {
  const sx = size.width / templateReference.width;
  const sy = size.height / templateReference.height;
  const fontScale = size.height / templateReference.height;
  return template.regions.map((region, index) => {
    const x = Math.round(region.x * sx);
    const y = Math.round(region.y * sy);
    const box = {
      x,
      y,
      width: Math.max(1, Math.round((region.x + region.width) * sx) - x),
      height: Math.max(1, Math.round((region.y + region.height) * sy) - y)
    };
    const common = { id: ids(), morphKey: ids(), name: region.name, ...box, z: index + 1, placeholder: { role: region.role, prompt: region.prompt } };
    if (region.role === "image") {
      return elementSchema.parse({ ...common, type: "image", src: "placeholder", storage: "embedded", alt: region.prompt, lockAspectRatio: false });
    }
    return elementSchema.parse({
      ...common,
      type: "text",
      markdown: "",
      style: {
        fontFamily: theme.fontFamily,
        fontSize: Math.max(16, Math.round((region.fontSize ?? 32) * fontScale)),
        fontWeight: region.fontWeight ?? 400,
        color: theme.foreground,
        textAlign: region.textAlign ?? "left",
        verticalAlign: region.verticalAlign ?? "top",
        lineHeight: region.role === "title" ? 1.05 : 1.2,
        padding: 8
      }
    });
  });
}

export function applySlideTemplate(deck: Deck, slideId: string, templateId: string, ids: () => string = () => crypto.randomUUID()): { slideId: string; slotId?: string } | { error: string } {
  const template = slideTemplates.find((item) => item.id === templateId);
  if (!template) return { error: "Unknown template." };
  const index = deck.slides.findIndex((item) => item.id === slideId);
  const current = index < 0 ? undefined : deck.slides[index];
  if (!current) return { error: "That slide is no longer in the deck." };
  const page = slideSize(deck.size, current.orientation);
  const layoutName = current.orientation === "portrait" ? `${template.name} portrait` : template.name;
  let layoutId = Object.entries(deck.layouts).find(([, layout]) => layout.name === layoutName)?.[0];
  if (!layoutId) {
    layoutId = ids();
    deck.layouts[layoutId] = { name: layoutName, elements: buildTemplateElements(template, deck.theme, page, ids) };
  }
  const layout = deck.layouts[layoutId]!;
  const slotId = layout.elements.find((element) => element.placeholder?.role === "title")?.id ?? layout.elements.find((element) => element.type === "text")?.id;
  if ((current.elements.length === 0 && !current.layout) || current.layout) {
    current.layout = layoutId;
    current.slots = {};
    if (genericTitle(current.title)) current.title = template.name;
    return { slideId: current.id, slotId };
  }
  const id = ids();
  const slide: Slide = {
    id,
    title: template.name,
    notes: "",
    hidden: false,
    bibliography: false,
    hidePageNumber: false,
    orientation: current.orientation,
    advance: "click",
    advanceDelayMs: 0,
    transition: { type: "none", durationMs: 500, easing: "ease-in-out" },
    timeline: [],
    animationGroups: [],
    morphStates: [],
    slots: {},
    elements: [],
    layout: layoutId
  };
  deck.slides.splice(index + 1, 0, slide);
  return { slideId: id, slotId };
}

function genericTitle(title: string): boolean {
  return title === "Title slide" || title === "Untitled" || /^Slide \d+$/.test(title);
}
