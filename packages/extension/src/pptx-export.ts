import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";
import PptxGenJS from "pptxgenjs";
import {
  bibliographyBody,
  chartMarkup,
  citedEntries,
  expandCitationMarkers,
  fitChromeBox,
  formatCounter,
  formatPageLabel,
  isPlaceholderImage,
  morphMatchToken,
  paintLayoutElements,
  parseBibliography,
  parsePresentationMarkdown,
  slideSize,
  syncVectors,
  mermaidSvg,
  vectorMarkup,
  vectorsForPaint,
  type Citation,
  type Deck,
  type PresentationMarkdownBlock,
  type PresentationTextRun,
  type Slide,
  type SlideElement,
  type TableElement,
  type TextElement,
  type MediaStorage,
  type VectorElement,
  type AudioElement,
  type VideoElement
} from "@slidepix/core";
import { readDeckBibliography } from "./bibliography-file";
import { resolveContainedMediaPath } from "./contained-media";
import {
  addPptxWarning,
  postProcessPptx,
  type PptxExportWarning,
  type PptxSlidePatch
} from "./pptx-ooxml";

export type { PptxExportWarning, PptxExportWarningCode } from "./pptx-ooxml";

export interface PptxExportResult {
  slideCount: number;
  nativeObjectCount: number;
  warnings: PptxExportWarning[];
}

interface BuildContext {
  deck: Deck;
  deckPath: string;
  allowedLinkedRoots: string[];
  warnings: PptxExportWarning[];
  nativeObjectCount: number;
  mathSequence: number;
  citations: readonly Citation[];
  page: { width: number; height: number; mixed: boolean };
}

export async function buildPptxExport(
  deck: Deck,
  deckPath: string,
  destination: string,
  allowedLinkedRoots: string[]
): Promise<PptxExportResult> {
  const visibleSlides = deck.slides.filter((slide) => !slide.hidden);
  if (!visibleSlides.length) throw new Error("The deck has no visible slides to export.");
  await validateMedia(deck, deckPath, allowedLinkedRoots);

  const citations = citedEntries(deck, parseBibliography(await readDeckBibliography(deckPath, deck.bibliography, allowedLinkedRoots)));
  const page = presentationPage(deck, visibleSlides);
  const context: BuildContext = { deck, deckPath, allowedLinkedRoots, warnings: [], nativeObjectCount: 0, mathSequence: 0, citations, page };
  if (page.mixed) addPptxWarning(context.warnings, "mixed-page-size", "PowerPoint uses one page size. This deck mixes landscape and portrait slides, so the file keeps the deck page and leaves out anything outside it.");
  addFontWarnings(context);
  const pptx = createPresentation(deck, page);
  const patches: PptxSlidePatch[] = [];

  for (let visibleIndex = 0; visibleIndex < visibleSlides.length; visibleIndex += 1) {
    const sourceSlide = visibleSlides[visibleIndex]!;
    const layout = deck.layouts[sourceSlide.layout ?? ""];
    const backgroundImage = sourceSlide.backgroundImage ?? layout?.backgroundImage;
    const slide = pptx.addSlide();
    slide.background = background(sourceSlide, deck, context.warnings);
    if (backgroundImage) {
      slide.addImage({
        path: await containedMediaPath(deckPath, backgroundImage.src, backgroundImage.storage, allowedLinkedRoots),
        x: 0,
        y: 0,
        w: inches(context.page.width),
        h: inches(context.page.height)
      });
    }
    if (sourceSlide.notes) slide.addNotes(sourceSlide.notes);
    const patch: PptxSlidePatch = { slide: sourceSlide, math: [], pictures: [], animationTargets: new Map() };
    const layoutElements = vectorsForPaint(paintLayoutElements(sourceSlide, layout, "blank")).filter((item) => !item.hidden).sort((left, right) => left.z - right.z);
    const ownElements = vectorsForPaint(sourceSlide.elements.filter((item) => !item.hidden)).sort((left, right) => left.z - right.z);
    for (const element of layoutElements) {
      patch.animationTargets.set(element.id, await addNativeElement(pptx, slide, element, sourceSlide, patch, context, layoutElements));
    }
    for (const element of ownElements) {
      patch.animationTargets.set(element.id, await addNativeElement(pptx, slide, element, sourceSlide, patch, context, ownElements));
    }
    addPageNumber(slide, deck, sourceSlide, visibleIndex, visibleSlides.length, context);
    addBibliography(slide, deck, sourceSlide, context);
    patches.push(patch);
  }

  const generated = await pptx.write({ outputType: "nodebuffer", compression: true });
  const packageBytes = await postProcessPptx(Buffer.from(generated as Uint8Array), patches, context.warnings);
  const temporary = path.join(path.dirname(destination), `.${path.basename(destination)}-${randomUUID()}.tmp.pptx`);
  try {
    await writeFile(temporary, packageBytes);
    await replaceFile(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
  return { slideCount: visibleSlides.length, nativeObjectCount: context.nativeObjectCount, warnings: context.warnings };
}

function presentationPage(deck: Deck, slides: readonly Slide[]): { width: number; height: number; mixed: boolean } {
  const sizes = slides.map((slide) => slideSize(deck.size, slide.orientation));
  const first = sizes[0] ?? { width: deck.size.width, height: deck.size.height };
  const mixed = sizes.some((size) => size.width !== first.width || size.height !== first.height);
  if (mixed) return { width: deck.size.width, height: deck.size.height, mixed: true };
  return { width: first.width, height: first.height, mixed: false };
}

function placedChrome<T extends { x: number; y: number; width: number; height: number }>(box: T, slide: Slide, context: BuildContext): T {
  const slidePage = slideSize(context.deck.size, slide.orientation);
  if (slidePage.width !== context.page.width || slidePage.height !== context.page.height) return box;
  return fitChromeBox(box, context.deck.size, slidePage);
}

function createPresentation(deck: Deck, page: { width: number; height: number }): PptxGenJS {
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: "SLIDEPIX", width: inches(page.width), height: inches(page.height) });
  pptx.layout = "SLIDEPIX";
  pptx.author = deck.metadata.author;
  pptx.title = deck.metadata.title;
  pptx.subject = deck.metadata.description;
  pptx.company = "SlidePix";
  pptx.revision = "1";
  pptx.theme = { headFontFace: fontFace(deck.theme.fontFamily), bodyFontFace: fontFace(deck.theme.fontFamily) };
  return pptx;
}

async function addNativeElement(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  element: SlideElement,
  sourceSlide: Slide,
  patch: PptxSlidePatch,
  context: BuildContext,
  peers: readonly SlideElement[]
): Promise<string[]> {
  const name = nativeObjectName(element, sourceSlide, context.warnings);
  if (element.type === "text") return addTextElement(slide, element, name, sourceSlide, patch, context);
  if (element.type === "counter") {
    slide.addText(formatCounter(element.value, element.decimals, element.prefix, element.suffix, element.format), {
      ...position(element, name),
      fontFace: element.style.fontFamily.split(",")[0]?.replaceAll("\"", "").trim() || "Arial",
      fontSize: Math.max(1, element.style.fontSize * 0.75),
      color: element.style.color.replace("#", ""),
      align: element.style.textAlign,
      valign: "middle",
      bold: Number(element.style.fontWeight) >= 600
    });
    addPptxWarning(context.warnings, "counter-static", "The counter is exported as its current value. Count animations stay in the SlidePix presentation.", sourceSlide.id, element.id);
    context.nativeObjectCount += 1;
    return [name];
  }
  if (element.type === "shape") {
    const fill = pptxColor(element.fill, element.opacity, context.warnings, sourceSlide.id, element.id);
    const stroke = pptxColor(element.stroke, element.opacity, context.warnings, sourceSlide.id, element.id);
    const shape = element.shape === "ellipse" ? pptx.ShapeType.ellipse : element.shape === "triangle" ? pptx.ShapeType.triangle : element.borderRadius > 0 ? pptx.ShapeType.roundRect : pptx.ShapeType.rect;
    slide.addShape(shape, {
      ...position(element, name), rotate: element.rotation,
      rectRadius: element.shape === "rectangle" && element.borderRadius > 0 ? Math.min(1, element.borderRadius / Math.max(1, Math.min(element.width, element.height) / 2)) : undefined,
      fill: fill.visible ? { color: fill.color, transparency: fill.transparency } : { type: "none" },
      line: stroke.visible && element.strokeWidth > 0 ? { color: stroke.color, transparency: stroke.transparency, width: points(element.strokeWidth) } : { type: "none" },
      shadow: element.shadow.enabled ? pptxShadow(element.shadow) : undefined
    });
    context.nativeObjectCount += 1;
    return [name];
  }
  if (element.type === "table") {
    addTable(slide, element, position(element, name), sourceSlide, context);
    context.nativeObjectCount += 1;
    return [name];
  }
  if (element.type === "group") return [];
  if (element.type === "vector" || element.type === "chart" || element.type === "mermaid") return addDrawing(slide, element, name, peers, sourceSlide, context);
  if (element.type === "component") return addComponentInstance(pptx, slide, element, name, sourceSlide, patch, context);
  if (element.type === "image" && isPlaceholderImage(element)) {
    slide.addShape(pptx.ShapeType.rect, { ...position(element, name), fill: { type: "none" }, line: { color: "94A3B8", width: 1 } });
    context.nativeObjectCount += 1;
    return [name];
  }
  if (element.type === "image") {
    const source = await containedMediaPath(context.deckPath, element.src, element.storage, context.allowedLinkedRoots);
    slide.addImage({ ...position(element, name), path: source, rotate: element.rotation, transparency: Math.round((1 - element.opacity) * 100), altText: element.alt });
    patch.pictures.push({ objectName: name, crop: element.crop, borderRadius: element.borderRadius, edgeFade: element.edgeFade, border: element.border });
    if (element.edgeFade > 0) addPptxWarning(context.warnings, "edge-fade-approximated", "Image edge fade uses PowerPoint's native soft-edge effect, whose falloff differs slightly from SlidePix.", sourceSlide.id, element.id);
    context.nativeObjectCount += 1;
    return [name];
  }
  if (element.type === "manim") {
    const media = element.outputMedia;
    if (!media) {
      addPptxWarning(context.warnings, "manim-not-rendered", "Manim element has no rendered output yet.", sourceSlide.id, element.id);
      return [];
    }
    const source = await containedMediaPath(context.deckPath, media.src, media.storage, context.allowedLinkedRoots);
    if (element.output === "image") {
      slide.addImage({ ...position(element, name), path: source, rotate: element.rotation, transparency: Math.round((1 - element.opacity) * 100), altText: element.alt });
      patch.pictures.push({ objectName: name, crop: { x: 0, y: 0, width: 1, height: 1 }, borderRadius: 0, edgeFade: 0, border: { width: 0, color: "transparent" } });
      context.nativeObjectCount += 1;
      return [name];
    }
    slide.addMedia({ ...position(element, name), type: "video", path: source });
    patch.pictures.push({ objectName: name, borderRadius: 0, opacity: element.opacity, rotation: element.rotation });
    if (element.playback.muted || element.playback.loop || !element.playback.controls || element.playback.mode === "autoplay") {
      addPptxWarning(context.warnings, "video-playback-approximated", "The video remains embedded and editable, but PowerPoint may not preserve every SlidePix mute, loop, controls, or autoplay preference.", sourceSlide.id, element.id);
    }
    context.nativeObjectCount += 1;
    return [name];
  }
  if (element.type === "html") {
    slide.addText("HTML embed", {
      ...position(element, name),
      fontFace: "Arial",
      fontSize: 18,
      color: "334155",
      align: "center",
      valign: "middle",
      fill: { color: "F8FAFC" }
    });
    addPptxWarning(context.warnings, "html-omitted", "Interactive HTML stays in the SlidePix presentation and web export. PowerPoint receives a labeled placeholder.", sourceSlide.id, element.id);
    context.nativeObjectCount += 1;
    return [name];
  }
  if (element.type === "audio") {
    await addAudio(slide, element, name, sourceSlide, context);
    context.nativeObjectCount += 1;
    return [name];
  }
  await addVideo(slide, element, name, patch, sourceSlide, context);
  context.nativeObjectCount += 1;
  return [name];
}

function addTextElement(
  slide: PptxGenJS.Slide,
  element: TextElement,
  baseName: string,
  sourceSlide: Slide,
  patch: PptxSlidePatch,
  context: BuildContext
): string[] {
  const blocks = parsePresentationMarkdown(expandCitationMarkers(element.markdown, context.citations, context.deck.bibliography.citationFormat, context.deck.bibliography.indent));
  const tables = blocks.filter((block): block is Extract<PresentationMarkdownBlock, { type: "table" }> => block.type === "table");
  const textBlocks = blocks.filter((block): block is Exclude<PresentationMarkdownBlock, { type: "table" }> => block.type !== "table");
  const names: string[] = [];
  const tableShare = tables.length ? Math.min(0.65, tables.length / Math.max(1, blocks.length)) : 0;
  const textHeight = element.height * (1 - tableShare);

  if (textBlocks.length || !tables.length) {
    const name = tables.length ? `${baseName} text` : baseName;
    const runs = pptxTextRuns(textBlocks, element, name, sourceSlide, patch, context);
    const paint = pptxColor(element.style.color, element.opacity, context.warnings, sourceSlide.id, element.id);
    slide.addText(runs.length ? runs : "", {
      x: inches(element.x), y: inches(element.y), w: inches(element.width), h: inches(textHeight || element.height),
      objectName: name, rotate: element.rotation, margin: points(element.style.padding),
      fontFace: fontFace(element.style.fontFamily), fontSize: points(element.style.fontSize), bold: isBold(element.style.fontWeight),
      color: paint.color, transparency: paint.transparency, align: element.style.textAlign, valign: element.style.verticalAlign,
      lineSpacingMultiple: element.style.lineHeight, fit: "shrink", isTextBox: true
    });
    names.push(name);
    context.nativeObjectCount += 1;
  }

  tables.forEach((table, tableIndex) => {
    const name = `${baseName} table ${tableIndex + 1}`;
    const height = element.height * tableShare / tables.length;
    addMarkdownTable(slide, table, element, {
      x: inches(element.x), y: inches(element.y + textHeight + height * tableIndex), w: inches(element.width), h: inches(height), objectName: name
    }, sourceSlide, context);
    names.push(name);
    context.nativeObjectCount += 1;
  });
  if (tables.length && textBlocks.length) addPptxWarning(context.warnings, "markdown-layout-approximated", "Mixed Markdown text and tables are divided vertically into native PowerPoint objects.", sourceSlide.id, element.id);
  return names;
}

function pptxTextRuns(
  blocks: Exclude<PresentationMarkdownBlock, { type: "table" }>[],
  element: TextElement,
  objectName: string,
  sourceSlide: Slide,
  patch: PptxSlidePatch,
  context: BuildContext
): PptxGenJS.TextProps[] {
  const output: PptxGenJS.TextProps[] = [];
  blocks.forEach((block, blockIndex) => {
    if (block.type === "code") {
      appendCodeRuns(output, block.runs);
    } else if (block.type === "math") output.push(mathRun(block.latex, true, element, objectName, sourceSlide, patch, context));
    else block.runs.forEach((run, runIndex) => {
      const converted = inlineRun(run, element, objectName, block.type === "heading" ? block.level : undefined, sourceSlide, patch, context);
      if (block.type === "list-item" && runIndex === 0) converted.options = {
        ...converted.options,
        bullet: block.ordered ? { type: "number", indent: points(28 + (block.level ?? 0) * 24) } : { type: "bullet", indent: points(28 + (block.level ?? 0) * 24) },
        indentLevel: block.level ?? 0
      };
      output.push(converted);
    });
    const last = output.at(-1);
    if (last && blockIndex < blocks.length - 1) last.options = { ...last.options, breakLine: true, paraSpaceAfter: points(element.style.fontSize * 0.22) };
  });
  return output;
}

function appendCodeRuns(output: PptxGenJS.TextProps[], runs: Extract<PresentationMarkdownBlock, { type: "code" }>["runs"]): void {
  let lineStart = output.length;
  for (const run of runs) {
    const options: PptxGenJS.TextProps["options"] = {
      fontFace: "Consolas",
      color: codeColor(run.token),
      italic: run.token === "hljs-comment" || run.token === "hljs-quote"
    };
    const parts = run.text.replace(/\r\n?/g, "\n").split("\n");
    parts.forEach((part, partIndex) => {
      if (part) output.push({ text: part, options: { ...options } });
      if (partIndex >= parts.length - 1) return;
      // PptxGenJS mutates a rich-text run that contains a newline and can make
      // every following syntax token its own paragraph. Mark the actual line
      // boundary explicitly instead, while keeping the tokens on that line.
      if (output.length === lineStart) output.push({ text: " ", options: { ...options } });
      const last = output.at(-1)!;
      last.options = { ...last.options, breakLine: true };
      lineStart = output.length;
    });
  }
}

function inlineRun(
  run: PresentationTextRun,
  element: TextElement,
  objectName: string,
  headingLevel: number | undefined,
  sourceSlide: Slide,
  patch: PptxSlidePatch,
  context: BuildContext
): PptxGenJS.TextProps {
  if (run.kind === "math") return mathRun(run.latex, false, element, objectName, sourceSlide, patch, context);
  const scale = headingLevel === 1 ? 1.3 : headingLevel === 2 ? 1.15 : 1;
  return { text: run.text, options: {
    bold: run.bold || headingLevel !== undefined || isBold(element.style.fontWeight), italic: run.italic,
    strike: run.strike ? "sngStrike" : undefined, fontFace: run.code ? "Consolas" : fontFace(element.style.fontFamily),
    fontSize: points(element.style.fontSize * scale * (run.superscript ? 0.65 : run.small ? 0.75 : 1)), superscript: run.superscript, hyperlink: run.href ? { url: run.href } : undefined
  } };
}

function mathRun(latex: string, display: boolean, element: TextElement, objectName: string, slide: Slide, patch: PptxSlidePatch, context: BuildContext): PptxGenJS.TextProps {
  const placeholder = `SLIDEPIX_MATH_${++context.mathSequence}_${randomUUID().replaceAll("-", "")}`;
  patch.math.push({ placeholder, latex, display, objectName, slideId: slide.id, elementId: element.id });
  return { text: placeholder, options: { fontFace: "Cambria Math", fontSize: points(element.style.fontSize) } };
}

function addMarkdownTable(
  slide: PptxGenJS.Slide,
  table: Extract<PresentationMarkdownBlock, { type: "table" }>,
  element: TextElement,
  box: { x: number; y: number; w: number; h: number; objectName: string },
  sourceSlide: Slide,
  context: BuildContext
): void {
  const rows = table.rows.map((row) => row.map((cell) => ({
    text: cell.map((run) => run.kind === "math" ? run.latex : run.text).join(""),
    options: { fontFace: fontFace(element.style.fontFamily), fontSize: points(element.style.fontSize * 0.8), margin: points(element.style.padding) }
  }))) as PptxGenJS.TableRow[];
  slide.addTable(rows, { ...box, autoPage: false, border: { type: "solid", color: "94A3B8", pt: 1 }, fill: { color: "FFFFFF" } });
  if (table.rows.some((row) => row.some((cell) => cell.some((run) => run.kind === "math")))) addPptxWarning(context.warnings, "math-linearized", "Math inside a Markdown table is exported as editable linear text because PowerPoint table cells cannot contain OfficeMath objects.", sourceSlide.id, element.id);
}

function addTable(
  slide: PptxGenJS.Slide,
  element: TableElement,
  box: { x: number; y: number; w: number; h: number; objectName: string },
  sourceSlide: Slide,
  context: BuildContext
): void {
  const textPaint = pptxColor(element.style.color, element.opacity, context.warnings, sourceSlide.id, element.id);
  const borderPaint = pptxColor(element.style.borderColor, element.opacity, context.warnings, sourceSlide.id, element.id);
  const border = borderPaint.visible && element.style.borderWidth > 0 ? { type: "solid" as const, color: borderPaint.color, pt: points(element.style.borderWidth) } : { type: "none" as const };
  const rows: PptxGenJS.TableRow[] = Array.from({ length: element.rows }, (_, row) => Array.from({ length: element.columns }, (_, column) => {
    const fill = pptxColor(row === 0 && element.headerRow ? element.style.headerFill : element.style.cellFill, element.opacity, context.warnings, sourceSlide.id, element.id);
    const blocks = parsePresentationMarkdown(expandCitationMarkers(element.cells[row]?.[column] ?? "", context.citations, context.deck.bibliography.citationFormat, context.deck.bibliography.indent));
    const containsMath = blocks.some((block) => block.type === "math" || ((block.type === "paragraph" || block.type === "heading" || block.type === "list-item") && block.runs.some((run) => run.kind === "math")));
    if (containsMath) addPptxWarning(context.warnings, "math-linearized", "Math inside a table cell is exported as editable linear text because PowerPoint table cells cannot contain OfficeMath objects.", sourceSlide.id, element.id);
    return { text: blocks.map(blockPlainText).join("\n"), options: {
      fontFace: fontFace(element.style.fontFamily), fontSize: points(element.style.fontSize), bold: row === 0 && element.headerRow ? true : isBold(element.style.fontWeight),
      color: textPaint.color, transparency: textPaint.transparency, align: row === 0 && element.headerRow ? "center" : element.style.textAlign,
      valign: element.style.verticalAlign, margin: points(element.style.padding), fill: fill.visible ? { color: fill.color, transparency: fill.transparency } : { type: "none" as const }, border
    } };
  }));
  slide.addTable(rows, {
    ...box, rowH: Array.from({ length: element.rows }, () => box.h / element.rows), colW: Array.from({ length: element.columns }, () => box.w / element.columns),
    margin: points(element.style.padding), fontFace: fontFace(element.style.fontFamily), fontSize: points(element.style.fontSize),
    color: textPaint.color, transparency: textPaint.transparency, bold: isBold(element.style.fontWeight), align: element.style.textAlign,
    valign: element.style.verticalAlign, border, autoPage: false
  });
  if (element.rotation !== 0) addPptxWarning(context.warnings, "table-rotation-omitted", "PowerPoint does not support rotating native tables, so this table remains editable without rotation.", sourceSlide.id, element.id);
}

async function addAudio(slide: PptxGenJS.Slide, element: AudioElement, name: string, sourceSlide: Slide, context: BuildContext): Promise<void> {
  const source = await containedMediaPath(context.deckPath, element.src, element.storage, context.allowedLinkedRoots);
  slide.addMedia({ ...position(element, name), type: "audio", path: source });
  if (element.playback.muted || element.playback.loop || !element.playback.controls || element.playback.mode === "autoplay") {
    addPptxWarning(context.warnings, "audio-playback-approximated", "The audio remains embedded and editable, but PowerPoint may not preserve every SlidePix mute, loop, controls, or autoplay preference.", sourceSlide.id, element.id);
  }
}

async function addVideo(slide: PptxGenJS.Slide, element: VideoElement, name: string, patch: PptxSlidePatch, sourceSlide: Slide, context: BuildContext): Promise<void> {
  const source = await containedMediaPath(context.deckPath, element.src, element.storage, context.allowedLinkedRoots);
  const cover = element.poster ? await dataUri(await containedMediaPath(context.deckPath, element.poster, "embedded", context.allowedLinkedRoots)) : undefined;
  slide.addMedia({ ...position(element, name), type: "video", path: source, cover });
  patch.pictures.push({ objectName: name, borderRadius: element.borderRadius, opacity: element.opacity, rotation: element.rotation });
  if (element.playback.muted || element.playback.loop || !element.playback.controls || element.playback.mode === "autoplay") addPptxWarning(context.warnings, "video-playback-approximated", "The video remains embedded and editable, but PowerPoint may not preserve every SlidePix mute, loop, controls, or autoplay preference.", sourceSlide.id, element.id);
}

function addPageNumber(slide: PptxGenJS.Slide, deck: Deck, sourceSlide: Slide, visibleIndex: number, total: number, context: BuildContext): void {
  if (deck.header.enabled && deck.header.text) addChromeText(slide, placedChrome(deck.header, sourceSlide, context), deck.header.text, "SlidePix header", sourceSlide, context);
  if (deck.footer.enabled && deck.footer.text) addChromeText(slide, placedChrome(deck.footer, sourceSlide, context), deck.footer.text, "SlidePix footer", sourceSlide, context);
  if (sourceSlide.hidePageNumber || !deck.pageNumbers.enabled) return;
  const page = placedChrome(deck.pageNumbers, sourceSlide, context);
  addChromeText(slide, page, formatPageLabel(page.format, visibleIndex, total), `SlidePix page number ${visibleIndex + 1}`, sourceSlide, context);
  if (!page.progress.enabled || page.progress.thickness <= 0 || page.progress.width <= 0) return;
  const paint = pptxColor(page.progress.color, 1, context.warnings, sourceSlide.id);
  const ratio = Math.min(1, Math.max(0, (visibleIndex + 1) / Math.max(1, total)));
  const bar = placedChrome({ x: page.progress.x, y: page.progress.y, width: page.progress.width, height: page.progress.thickness }, sourceSlide, context);
  slide.addShape("rect", {
    x: inches(bar.x), y: inches(bar.y), w: inches(bar.width * ratio), h: inches(bar.height),
    fill: { color: paint.color, transparency: paint.transparency }, line: { type: "none" }, objectName: "SlidePix progress"
  });
  context.nativeObjectCount += 1;
}

function addChromeText(slide: PptxGenJS.Slide, box: { x: number; y: number; width: number; height: number; color: string; fontSize: number; align: "left" | "center" | "right" }, text: string, name: string, sourceSlide: Slide, context: BuildContext): void {
  const paint = pptxColor(box.color, 1, context.warnings, sourceSlide.id);
  slide.addText(text, {
    x: inches(box.x), y: inches(box.y), w: inches(box.width), h: inches(box.height), margin: 0,
    align: box.align, valign: "middle", fontSize: points(box.fontSize), fontFace: fontFace(context.deck.theme.fontFamily),
    color: paint.color, transparency: paint.transparency, objectName: name
  });
  context.nativeObjectCount += 1;
}

function addBibliography(slide: PptxGenJS.Slide, deck: Deck, sourceSlide: Slide, context: BuildContext): void {
  if (!sourceSlide.bibliography) return;
  const bibliography = deck.bibliography;
  const body = bibliographyBody(context.citations, bibliography.format, bibliography.indent, Boolean(bibliography.file.trim() || bibliography.source.trim()));
  const paint = pptxColor(deck.theme.foreground, 1, context.warnings, sourceSlide.id);
  const shared = { margin: 0, align: "left" as const, valign: "top" as const, fontFace: fontFace(deck.theme.fontFamily), color: paint.color, transparency: paint.transparency };
  const title = placedChrome(bibliography.titleBox, sourceSlide, context);
  const list = placedChrome(bibliography.listBox, sourceSlide, context);
  slide.addText(bibliography.title || "Bibliography", {
    x: inches(title.x), y: inches(title.y), w: inches(title.width), h: inches(title.height),
    ...shared, fontSize: points(48), bold: true, objectName: "SlidePix bibliography"
  });
  slide.addText(body, {
    x: inches(list.x), y: inches(list.y), w: inches(list.width), h: inches(list.height),
    ...shared, fontSize: points(28), objectName: "SlidePix citations"
  });
  context.nativeObjectCount += 2;
}

function nativeObjectName(element: SlideElement, slide: Slide, warnings: PptxExportWarning[]): string {
  const token = morphMatchToken(element, slide.elements);
  const name = element.name?.trim();
  if (token.startsWith("id:") && name) addPptxWarning(warnings, "morph-match-ambiguous", `Element name “${name}” is repeated on this slide, so this object does not morph.`, slide.id, element.id);
  return `!!${token}`;
}

function addDrawing(slide: PptxGenJS.Slide, element: Extract<SlideElement, { type: "vector" | "chart" | "mermaid" }>, name: string, peers: readonly SlideElement[], sourceSlide: Slide, context: BuildContext): string[] {
  const svg = element.type === "vector" ? vectorMarkup(element) : element.type === "chart" ? chartMarkup(element, peers.filter((item) => item.type === "table")) : mermaidSvg(element.source);
  if (!svg) {
    addPptxWarning(context.warnings, "drawn-as-svg", "The drawing had no exportable SVG.", sourceSlide.id, element.id);
    return [];
  }
  slide.addImage({ data: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`, ...position(element, name), rotate: element.rotation });
  addPptxWarning(context.warnings, "drawn-as-svg", element.type === "chart" ? "The chart is exported as an SVG picture." : element.type === "mermaid" ? "The Mermaid diagram is exported as an SVG picture." : "The vector drawing is exported as an SVG picture.", sourceSlide.id, element.id);
  context.nativeObjectCount += 1;
  return [name];
}

async function addComponentInstance(pptx: PptxGenJS, slide: PptxGenJS.Slide, element: Extract<SlideElement, { type: "component" }>, name: string, sourceSlide: Slide, patch: PptxSlidePatch, context: BuildContext): Promise<string[]> {
  const component = context.deck.components[element.componentId];
  if (!component) {
    addPptxWarning(context.warnings, "missing-component", "This component is no longer in the deck.", sourceSlide.id, element.id);
    return [];
  }
  const sx = element.width / component.width;
  const sy = element.height / component.height;
  const names: string[] = [];
  for (const child of component.elements.filter((item) => !item.hidden && item.type !== "group")) {
    names.push(...await addNativeElement(pptx, slide, placeComponentChild(child, element, sx, sy), sourceSlide, patch, context, component.elements));
  }
  if (!names.length) addPptxWarning(context.warnings, "missing-component", `Component “${name}” has nothing to export.`, sourceSlide.id, element.id);
  return names;
}

function placeComponentChild(child: SlideElement, instance: Extract<SlideElement, { type: "component" }>, sx: number, sy: number): SlideElement {
  const placed: SlideElement = {
    ...structuredClone(child),
    id: `${instance.id}:${child.id}`,
    x: instance.x + child.x * sx,
    y: instance.y + child.y * sy,
    width: Math.max(1, child.width * sx),
    height: Math.max(1, child.height * sy),
    rotation: child.rotation + instance.rotation,
    opacity: Math.min(1, child.opacity * instance.opacity)
  };
  if (placed.type === "text" || placed.type === "table") placed.style = { ...placed.style, fontSize: placed.style.fontSize * Math.min(sx, sy) };
  if (placed.type === "vector" && placed.kind === "connector" && placed.from && placed.to) {
    const from = placed.from;
    const to = placed.to;
    placed.from = { ...from, x: instance.x + from.x * sx, y: instance.y + from.y * sy };
    delete placed.from.elementId;
    placed.to = { ...to, x: instance.x + to.x * sx, y: instance.y + to.y * sy };
    delete placed.to.elementId;
    if (placed.bend) placed.bend = { x: instance.x + placed.bend.x * sx, y: instance.y + placed.bend.y * sy };
    syncVectors([placed], [placed]);
  }
  return placed;
}

function addFontWarnings(context: BuildContext): void {
  const fonts = new Set([context.deck.theme.fontFamily]);
  for (const slide of context.deck.slides.filter((item) => !item.hidden)) for (const element of slide.elements.filter((item) => !item.hidden)) if (element.type === "text" || element.type === "table") fonts.add(element.style.fontFamily);
  for (const font of fonts) addPptxWarning(context.warnings, "font-not-embedded", `Font “${fontFace(font)}” is referenced but not embedded; PowerPoint may substitute it when unavailable.`);
}

async function validateMedia(deck: Deck, deckPath: string, allowedLinkedRoots: string[]): Promise<void> {
  const checkElement = async (element: SlideElement) => {
    if (element.hidden || isPlaceholderImage(element)) return;
    if (element.type === "manim") {
      if (element.outputMedia) await containedMediaPath(deckPath, element.outputMedia.src, element.outputMedia.storage, allowedLinkedRoots);
      return;
    }
    if (element.type === "chart" && element.sheet?.source) {
      await containedMediaPath(deckPath, element.sheet.source.src, element.sheet.source.storage, allowedLinkedRoots);
      return;
    }
    if (element.type !== "image" && element.type !== "video" && element.type !== "audio") return;
    await containedMediaPath(deckPath, element.src, element.storage, allowedLinkedRoots);
    if (element.type === "video" && element.poster) await containedMediaPath(deckPath, element.poster, "embedded", allowedLinkedRoots);
  };
  for (const layout of Object.values(deck.layouts)) {
    if (layout.backgroundImage) await containedMediaPath(deckPath, layout.backgroundImage.src, layout.backgroundImage.storage, allowedLinkedRoots);
    for (const element of layout.elements) await checkElement(element);
  }
  for (const component of Object.values(deck.components)) for (const element of component.elements) await checkElement(element);
  for (const slide of deck.slides) {
    if (slide.hidden) continue;
    if (slide.backgroundImage) await containedMediaPath(deckPath, slide.backgroundImage.src, slide.backgroundImage.storage, allowedLinkedRoots);
    for (const slot of Object.values(slide.slots)) if (slot.src && slot.storage && slot.src !== "placeholder") await containedMediaPath(deckPath, slot.src, slot.storage, allowedLinkedRoots);
    for (const element of slide.elements) await checkElement(element);
  }
}

function background(slide: Slide, deck: Deck, warnings: PptxExportWarning[]): PptxGenJS.BackgroundProps {
  const paint = pptxColor(slide.background ?? deck.layouts[slide.layout ?? ""]?.background ?? deck.theme.background, 1, warnings, slide.id);
  return paint.visible ? { color: paint.color, transparency: paint.transparency } : { color: "FFFFFF", transparency: 100 };
}

function blockPlainText(block: PresentationMarkdownBlock): string {
  if (block.type === "code") return block.code;
  if (block.type === "math") return block.latex;
  if (block.type === "table") return block.rows.map((row) => row.map((cell) => cell.map((run) => run.kind === "math" ? run.latex : run.text).join("")).join("\t")).join("\n");
  return block.runs.map((run) => run.kind === "math" ? run.latex : run.text).join("");
}

function position(element: SlideElement, objectName: string): { x: number; y: number; w: number; h: number; objectName: string } {
  return { x: inches(element.x), y: inches(element.y), w: inches(element.width), h: inches(element.height), objectName };
}

function pptxColor(value: string, opacity: number, warnings?: PptxExportWarning[], slideId?: string, elementId?: string): { color: string; transparency: number; visible: boolean } {
  const text = value.trim();
  if (text.toLowerCase() === "transparent") return { color: "FFFFFF", transparency: 100, visible: false };
  let match = /^#([0-9a-f]{3})([0-9a-f])?$/i.exec(text);
  if (match) {
    const color = [...match[1]!].map((digit) => digit + digit).join("").toUpperCase();
    const alpha = match[2] ? Number.parseInt(match[2] + match[2], 16) / 255 : 1;
    return { color, transparency: transparency(alpha * opacity), visible: alpha * opacity > 0 };
  }
  match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(text);
  if (match) {
    const alpha = match[2] ? Number.parseInt(match[2], 16) / 255 : 1;
    return { color: match[1]!.toUpperCase(), transparency: transparency(alpha * opacity), visible: alpha * opacity > 0 };
  }
  match = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(text);
  if (match) {
    const color = [match[1], match[2], match[3]].map((item) => Math.max(0, Math.min(255, Number(item))).toString(16).padStart(2, "0")).join("").toUpperCase();
    const alpha = match[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(match[4])));
    return { color, transparency: transparency(alpha * opacity), visible: alpha * opacity > 0 };
  }
  const named = ({ black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", blue: "0000FF", yellow: "FFFF00", gray: "808080", grey: "808080", orange: "FFA500", purple: "800080" } as Record<string, string>)[text.toLowerCase()];
  if (named) return { color: named, transparency: transparency(opacity), visible: opacity > 0 };
  if (warnings) addPptxWarning(warnings, "color-approximated", `Color “${value}” is not directly representable and was exported as black.`, slideId, elementId);
  return { color: "000000", transparency: transparency(opacity), visible: opacity > 0 };
}

function pptxShadow(shadow: Extract<SlideElement, { type: "shape" }>["shadow"]): PptxGenJS.ShadowProps {
  const paint = pptxColor(shadow.color, 1);
  return { type: "outer", color: paint.color, opacity: (100 - paint.transparency) / 100, blur: points(shadow.blur), offset: points(Math.hypot(shadow.offsetX, shadow.offsetY)), angle: (Math.atan2(shadow.offsetY, shadow.offsetX) * 180 / Math.PI + 360) % 360 };
}

function fontFace(stack: string): string {
  const first = stack.split(",")[0]?.trim().replace(/^['"]|['"]$/g, "") || "Arial";
  return ["system-ui", "-apple-system", "BlinkMacSystemFont", "sans-serif"].includes(first) ? "Arial" : first;
}
function isBold(weight: TextElement["style"]["fontWeight"]): boolean { return typeof weight === "number" ? weight >= 600 : /bold|[6-9]00/i.test(weight); }
function codeColor(token: string | undefined): string {
  if (["hljs-keyword", "hljs-selector-tag", "hljs-literal"].includes(token ?? "")) return "C084FC";
  if (["hljs-string", "hljs-attr"].includes(token ?? "")) return "A7F3D0";
  if (["hljs-number", "hljs-symbol"].includes(token ?? "")) return "FBBF24";
  if (["hljs-title", "hljs-function"].includes(token ?? "")) return "7DD3FC";
  if (["hljs-built_in", "hljs-type"].includes(token ?? "")) return "F9A8D4";
  if (["hljs-comment", "hljs-quote"].includes(token ?? "")) return "94A3B8";
  if (token === "hljs-meta") return "FB923C";
  return "E2E8F0";
}

const LOGICAL_PIXELS_PER_INCH = 144;
function points(pixels: number): number { return pixels * 72 / LOGICAL_PIXELS_PER_INCH; }
function inches(pixels: number): number { return pixels / LOGICAL_PIXELS_PER_INCH; }
function transparency(opacity: number): number { return Math.max(0, Math.min(100, Math.round((1 - opacity) * 100))); }

async function containedMediaPath(deckPath: string, reference: string, storage: MediaStorage, allowedLinkedRoots: string[]): Promise<string> {
  return resolveContainedMediaPath(deckPath, reference, storage, allowedLinkedRoots);
}

async function dataUri(filePath: string): Promise<string> {
  const extension = path.extname(filePath).toLowerCase();
  const mime = extension === ".jpg" || extension === ".jpeg" ? "image/jpeg" : extension === ".gif" ? "image/gif" : extension === ".svg" ? "image/svg+xml" : "image/png";
  return `data:${mime};base64,${(await readFile(filePath)).toString("base64")}`;
}

async function replaceFile(temporary: string, destination: string): Promise<void> {
  try { await rename(temporary, destination); }
  catch (error) {
    if (!(["EEXIST", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? ""))) throw error;
    const backup = `${destination}.${randomUUID()}.bak`;
    await rename(destination, backup);
    try { await rename(temporary, destination); await rm(backup, { force: true }); }
    catch (replacementError) { try { await rename(backup, destination); } catch { /* keep backup */ } throw replacementError; }
  }
}
