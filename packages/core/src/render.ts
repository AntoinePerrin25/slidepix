import MarkdownIt from "markdown-it";
import katex from "katex";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import cssLanguage from "highlight.js/lib/languages/css";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdownLanguage from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
// markdown-it-katex does not publish TypeScript declarations.
// @ts-ignore The plugin follows MarkdownIt's standard PluginSimple shape.
import markdownItKatex from "markdown-it-katex";
import { animationOffsets } from "./animations.js";
import { bibliographyBody, citedEntries, expandCitationMarkers, parseBibliography, type Citation } from "./bibliography.js";
import { manimScriptFileLabel } from "./manim.js";
import { isPlaceholderImage, paintLayoutElements, vectorsForPaint } from "./compose.js";
import { chartMarkup } from "./charts.js";
import { fitChromeBox, morphMatchToken, slideSize, type Deck, type ImageElement, type ManimElement, type MediaStorage, type Slide, type SlideElement } from "./schema.js";
import { morphColorRuntime } from "./color.js";
import { vectorMarkup } from "./vector.js";
import { mermaidMarkup, mermaidTheme } from "./mermaid.js";
import { counterLayout, counterMarkup } from "./counter.js";
import { HTML_EMBED_SANDBOX, YOUTUBE_EMBED_ALLOW, YOUTUBE_EMBED_SANDBOX, htmlEmbedDocument, youtubeEmbedSrc } from "./html-embed.js";

for (const [name, language] of Object.entries({ bash, c, cpp, css: cssLanguage, java, javascript, json, markdown: markdownLanguage, python, rust, typescript, xml })) {
  hljs.registerLanguage(name, language);
}
hljs.registerAliases(["sh", "shell", "zsh"], { languageName: "bash" });
hljs.registerAliases(["js", "jsx"], { languageName: "javascript" });
hljs.registerAliases(["ts", "tsx"], { languageName: "typescript" });
hljs.registerAliases(["html", "svg"], { languageName: "xml" });

const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
  highlight(code, language) {
    const requested = language.trim().toLowerCase();
    const selected = requested && hljs.getLanguage(requested) ? requested : undefined;
    const highlighted = selected ? hljs.highlight(code, { language: selected }) : hljs.highlightAuto(code);
    const lang = escapeHtml((selected ?? requested) || "text");
    return `<pre class="slidepix-code" data-language="${lang}"><code class="hljs">${highlighted.value}</code></pre>`;
  }
}).use(markdownItKatex, { output: "mathml", throwOnError: false });

// markdown-it-katex tokenizes the delimiters, but its transitive KaTeX is an
// old release whose HTML is incompatible with the current webview stylesheet.
// Render those tokens with the core's direct KaTeX dependency instead.
markdown.renderer.rules.math_inline = (tokens, index) => katex.renderToString(tokens[index]!.content, {
  output: "htmlAndMathml",
  throwOnError: false,
});
markdown.renderer.rules.math_block = (tokens, index) => `${katex.renderToString(tokens[index]!.content, {
  output: "htmlAndMathml",
  throwOnError: false,
  displayMode: true,
})}`;

// The rendered text container preserves author whitespace for tabs. MarkdownIt's
// default `<br>\n` would therefore paint a second line after every soft break.
markdown.renderer.rules.image = () => "";
markdown.renderer.rules.softbreak = () => "<br>";
markdown.renderer.rules.hardbreak = () => "<br>";

markdown.inline.ruler.before("emphasis", "cite_sup", citationWrap("sup"));
markdown.inline.ruler.before("emphasis", "cite_small", citationWrap("small"));
markdown.renderer.rules.cite_sup_open = () => '<sup class="slidepix-citation-sup">';
markdown.renderer.rules.cite_sup_close = () => "</sup>";
markdown.renderer.rules.cite_small_open = () => '<span class="slidepix-citation-small">';
markdown.renderer.rules.cite_small_close = () => "</span>";

markdown.validateLink = (url) => /^(https?:|mailto:|#)/i.test(url);

function citationWrap(name: "sup" | "small") {
  const marker = `#${name}{`;
  return (state: CitationInlineState, silent: boolean) => {
    if (!state.src.startsWith(marker, state.pos)) return false;
    const open = state.pos + marker.length - 1;
    const close = matchingBrace(state.src, open);
    if (close < 0) return false;
    if (!silent) {
      const token = state.push(`cite_${name}_open`, name === "sup" ? "sup" : "span", 1);
      token.markup = marker;
      const inner: unknown[] = [];
      state.md.inline.parse(state.src.slice(open + 1, close), state.md, state.env, inner);
      state.tokens.push(...inner);
      state.push(`cite_${name}_close`, name === "sup" ? "sup" : "span", -1);
    }
    state.pos = close + 1;
    return true;
  };
}

type CitationInlineState = {
  src: string;
  pos: number;
  env: unknown;
  tokens: unknown[];
  md: { inline: { parse(source: string, md: unknown, env: unknown, out: unknown[]): void } };
  push(type: string, tag: string, nesting: number): { markup?: string };
};

function matchingBrace(source: string, open: number): number {
  if (source[open] !== "{") return -1;
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") {
      depth -= 1;
      if (!depth) return index;
    }
  }
  return -1;
}

export type AssetResolver = (reference: string, storage: MediaStorage) => string;

export type PresentationTextRun = {
  kind: "text";
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  superscript?: boolean;
  small?: boolean;
  code?: boolean;
  href?: string;
} | {
  kind: "math";
  latex: string;
};

export type PresentationCodeRun = {
  text: string;
  token?: string;
};

export type PresentationMarkdownBlock = {
  type: "paragraph" | "heading" | "list-item";
  runs: PresentationTextRun[];
  level?: number;
  ordered?: boolean;
} | {
  type: "code";
  code: string;
  language: string;
  runs: PresentationCodeRun[];
} | {
  type: "math";
  latex: string;
} | {
  type: "table";
  rows: PresentationTextRun[][][];
  headerRow: boolean;
};

const TAB_STOP = "\uE000";

function protectTabs(source: string): string {
  return source.replaceAll("\t", TAB_STOP);
}

function restoreTabs(source: string): string {
  return source.replaceAll(TAB_STOP, "\t");
}

function normalizeMarkdown(source: string): string {
  const lines = source.split("\n");
  const normalized: string[] = [];
  let listRun = 0;
  let fence: string | undefined;
  for (const line of lines) {
    const marker = line.match(/^\s*(```+|~~~+)/)?.[1];
    if (marker) fence = fence ? undefined : marker[0];
    const listItem = !fence && /^\s*(?:[-+*]|\d+[.)])\s+/.test(line);
    const plainAfterList = !fence && listRun >= 2 && line.trim() !== "" && !listItem && !/^\s/.test(line);
    if (plainAfterList && normalized.at(-1) !== "") normalized.push("");
    normalized.push(line);
    listRun = listItem ? listRun + 1 : plainAfterList || line.trim() === "" ? 0 : listRun;
  }
  return normalized.join("\n");
}

export function renderMarkdown(source: string): string {
  return restoreTabs(markdown.render(protectTabs(normalizeMarkdown(source))));
}

export function renderPresentationMathMl(latex: string, displayMode = false): string {
  return katex.renderToString(latex, { output: "mathml", throwOnError: false, displayMode });
}

/**
 * Parses the same configured Markdown dialect used by renderMarkdown into a
 * presentation-neutral structure. Non-HTML exporters consume this instead of
 * maintaining a second Markdown interpretation.
 */
export function parsePresentationMarkdown(source: string): PresentationMarkdownBlock[] {
  const tokens = markdown.parse(protectTabs(normalizeMarkdown(source)), {});
  const blocks: PresentationMarkdownBlock[] = [];
  const lists: Array<{ ordered: boolean }> = [];
  let headingLevel: number | undefined;
  let inListItem = false;

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token.type === "heading_open") {
      headingLevel = Number(token.tag.slice(1)) || 1;
      continue;
    }
    if (token.type === "heading_close") {
      headingLevel = undefined;
      continue;
    }
    if (token.type === "bullet_list_open" || token.type === "ordered_list_open") {
      lists.push({ ordered: token.type === "ordered_list_open" });
      continue;
    }
    if (token.type === "bullet_list_close" || token.type === "ordered_list_close") {
      lists.pop();
      continue;
    }
    if (token.type === "list_item_open") {
      inListItem = true;
      continue;
    }
    if (token.type === "list_item_close") {
      inListItem = false;
      continue;
    }
    if (token.type === "table_open") {
      const rows: PresentationTextRun[][][] = [];
      let row: PresentationTextRun[][] | undefined;
      let headerRow = false;
      for (index += 1; index < tokens.length && tokens[index]!.type !== "table_close"; index += 1) {
        const tableToken = tokens[index]!;
        if (tableToken.type === "thead_open") headerRow = true;
        else if (tableToken.type === "tr_open") row = [];
        else if (tableToken.type === "tr_close" && row) {
          rows.push(row);
          row = undefined;
        } else if (tableToken.type === "inline" && row) {
          row.push(parseInlineRuns(tableToken.children ?? []));
        }
      }
      blocks.push({ type: "table", rows, headerRow });
      continue;
    }
    if (token.type === "inline") {
      const runs = parseInlineRuns(token.children ?? []);
      if (headingLevel !== undefined) blocks.push({ type: "heading", level: headingLevel, runs });
      else if (inListItem && lists.length) blocks.push({ type: "list-item", level: lists.length - 1, ordered: lists.at(-1)!.ordered, runs });
      else blocks.push({ type: "paragraph", runs });
      continue;
    }
    if (token.type === "fence" || token.type === "code_block") {
      const language = token.info.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? "";
      const code = restoreTabs(token.content);
      blocks.push({ type: "code", code, language, runs: highlightCodeRuns(code, language) });
      continue;
    }
    if (token.type === "math_block") blocks.push({ type: "math", latex: token.content.trim() });
  }
  return blocks;
}

function parseInlineRuns(tokens: Array<{ type: string; content: string; attrGet(name: string): string | null }>): PresentationTextRun[] {
  const runs: PresentationTextRun[] = [];
  const style = { bold: false, italic: false, strike: false, superscript: 0, small: 0, href: undefined as string | undefined };
  for (const token of tokens) {
    if (token.type === "strong_open") style.bold = true;
    else if (token.type === "strong_close") style.bold = false;
    else if (token.type === "cite_sup_open") { style.superscript += 1; style.small += 1; }
    else if (token.type === "cite_sup_close") { style.superscript = Math.max(0, style.superscript - 1); style.small = Math.max(0, style.small - 1); }
    else if (token.type === "cite_small_open") style.small += 1;
    else if (token.type === "cite_small_close") style.small = Math.max(0, style.small - 1);
    else if (token.type === "em_open") style.italic = true;
    else if (token.type === "em_close") style.italic = false;
    else if (token.type === "s_open") style.strike = true;
    else if (token.type === "s_close") style.strike = false;
    else if (token.type === "link_open") style.href = token.attrGet("href") ?? undefined;
    else if (token.type === "link_close") style.href = undefined;
    else if (token.type === "math_inline") runs.push({ kind: "math", latex: token.content });
    else if (token.type === "softbreak" || token.type === "hardbreak") pushTextRun(runs, "\n", style);
    else if (token.type === "code_inline") pushTextRun(runs, restoreTabs(token.content), { ...style, code: true });
    else if (token.type === "text") pushTextRun(runs, restoreTabs(token.content), style);
    else if (token.type === "image") pushTextRun(runs, token.content, style);
  }
  return runs;
}

function pushTextRun(
  runs: PresentationTextRun[],
  text: string,
  style: { bold?: boolean; italic?: boolean; strike?: boolean; superscript?: number; small?: number; code?: boolean; href?: string }
): void {
  if (!text) return;
  const next: Extract<PresentationTextRun, { kind: "text" }> = {
    kind: "text",
    text,
    ...(style.bold ? { bold: true } : {}),
    ...(style.italic ? { italic: true } : {}),
    ...(style.strike ? { strike: true } : {}),
    ...(style.superscript ? { superscript: true } : {}),
    ...(style.small ? { small: true } : {}),
    ...(style.code ? { code: true } : {}),
    ...(style.href ? { href: style.href } : {})
  };
  const previous = runs.at(-1);
  if (previous?.kind === "text" && sameRunStyle(previous, next)) previous.text += text;
  else runs.push(next);
}

function sameRunStyle(left: Extract<PresentationTextRun, { kind: "text" }>, right: Extract<PresentationTextRun, { kind: "text" }>): boolean {
  return left.bold === right.bold && left.italic === right.italic && left.strike === right.strike && left.superscript === right.superscript && left.small === right.small && left.code === right.code && left.href === right.href;
}

function highlightCodeRuns(code: string, requestedLanguage: string): PresentationCodeRun[] {
  const selected = requestedLanguage && hljs.getLanguage(requestedLanguage) ? requestedLanguage : undefined;
  const html = selected ? hljs.highlight(code, { language: selected }).value : hljs.highlightAuto(code).value;
  const runs: PresentationCodeRun[] = [];
  const classes: string[] = [];
  for (const match of html.matchAll(/<span class="([^"]+)">|<\/span>|([^<]+)/g)) {
    if (match[1]) classes.push(match[1].split(/\s+/).find((value) => value.startsWith("hljs-")) ?? "");
    else if (match[0] === "</span>") classes.pop();
    else if (match[2]) {
      const text = decodeHtml(match[2]);
      const token = [...classes].reverse().find(Boolean);
      const previous = runs.at(-1);
      if (previous && previous.token === token) previous.text += text;
      else runs.push({ text, ...(token ? { token } : {}) });
    }
  }
  return runs;
}

function decodeHtml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_match, entity: string) => {
    if (entity[0] === "#") {
      const hexadecimal = entity[1]?.toLowerCase() === "x";
      const code = Number.parseInt(entity.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    }
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[entity.toLowerCase()] ?? "";
  });
}

export function roundedEdgeFadeMask(width: number, height: number, borderRadius: number, edgeFade: number): string | undefined {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const fade = Math.min(Math.max(0, edgeFade), Math.min(safeWidth, safeHeight) / 2);
  if (fade <= 0) return undefined;
  const radius = Math.min(Math.max(0, borderRadius), Math.min(safeWidth, safeHeight) / 2);
  const inset = Math.min(fade * 0.72, Math.min(safeWidth, safeHeight) / 2 - 0.01);
  const blur = Math.max(0.5, fade * 0.36);
  const innerRadius = Math.max(0, radius - inset);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${token(safeWidth)} ${token(safeHeight)}"><defs><filter id="fade" x="-25%" y="-25%" width="150%" height="150%"><feGaussianBlur stdDeviation="${token(blur)}"/></filter></defs><rect x="${token(inset)}" y="${token(inset)}" width="${token(Math.max(0.01, safeWidth - inset * 2))}" height="${token(Math.max(0.01, safeHeight - inset * 2))}" rx="${token(innerRadius)}" fill="white" filter="url(#fade)"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

export function formatPageLabel(format: string, visibleIndex: number, total: number): string {
  return (format.trim() || "{n}").replaceAll("{n}", String(visibleIndex + 1)).replaceAll("{total}", String(total));
}

export function renderSlideMarkup(
  deck: Deck,
  slide: Slide,
  visibleIndex: number,
  resolveAsset: AssetResolver = (value) => value,
  citations: readonly Citation[] = []
): string {
  const layout = deck.layouts[slide.layout ?? ""];
  const layoutSource = paintLayoutElements(slide, layout, "blank");
  const layoutElements = vectorsForPaint(paintable(layoutSource), layoutSource).sort((a, b) => a.z - b.z);
  const ownElements = vectorsForPaint(paintable(slide.elements), slide.elements).sort((a, b) => a.z - b.z);
  const elements = [
    ...layoutElements.map((element) => renderElement(element, elementListFor(element, layoutSource, slide.elements), resolveAsset, citations, deck.bibliography.citationFormat, deck.bibliography.indent, deck.components, deck.theme, "", "layout")),
    ...ownElements.map((element) => renderElement(element, elementListFor(element, layoutSource, slide.elements), resolveAsset, citations, deck.bibliography.citationFormat, deck.bibliography.indent, deck.components, deck.theme, "", "slide"))
  ]
    .join("");
  const background = slide.background ?? layout?.background ?? deck.theme.background;
  const backgroundSource = slide.backgroundImage ?? layout?.backgroundImage;
  const backgroundImage = backgroundSource
    ? `;background-image:url('${cssUrl(resolveAsset(backgroundSource.src, backgroundSource.storage))}');background-size:100% 100%;background-repeat:no-repeat`
    : "";
  const total = deck.slides.filter((item) => !item.hidden).length;
  const chrome = renderChrome(deck, slide, visibleIndex, total, citations);
  const page = slideSize(deck.size, slide.orientation);
  return `<section class="slidepix-slide" data-slide-id="${attr(slide.id)}" data-width="${page.width}" data-height="${page.height}" data-orientation="${attr(slide.orientation)}" style="${attr(`page:slidepix-${page.width}x${page.height};width:${page.width}px;height:${page.height}px;background-color:${css(background)}${backgroundImage}`)}">${elements}${chrome}</section>`;
}

export function renderDeckDocument(
  deck: Deck,
  resolveAsset: AssetResolver = (value) => value,
  options: { mode?: "print" | "present" | "contact" | "frame"; selectedSlideIds?: string[]; columns?: number; bibliographySource?: string } = {}
): string {
  const mode = options.mode ?? "print";
  const selected = options.selectedSlideIds?.length ? new Set(options.selectedSlideIds) : undefined;
  const slides = deck.slides.filter((slide) => !slide.hidden && (!selected || selected.has(slide.id)));
  const citations = citedEntries(deck, parseBibliography(options.bibliographySource ?? ""));
  const markup = slides.map((slide) => {
    const visibleIndex = deck.slides.filter((item) => !item.hidden).findIndex((item) => item.id === slide.id);
    return renderSlideMarkup(deck, slide, visibleIndex, resolveAsset, citations);
  }).join("");
  const columns = Math.max(1, options.columns ?? Math.ceil(Math.sqrt(slides.length)));
  const runtime = mode === "present" ? presentationScript(deck) : mode === "frame" ? frameScript(deck) : "";
  const stage = mode === "present" || mode === "frame" ? `<div class="slidepix-stage">${markup}</div>` : markup;
  return `<!doctype html><html class="mode-${mode}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${baseStyles(deck, mode, columns)}</style></head><body class="mode-${mode}"><main>${stage}</main>${runtime}</body></html>`;
}

function renderChrome(deck: Deck, slide: Slide, visibleIndex: number, total: number, citations: readonly Citation[]): string {
  const page = slideSize(deck.size, slide.orientation);
  const place = <T extends { x: number; y: number; width: number; height: number }>(box: T): T => fitChromeBox(box, deck.size, page);
  const parts: string[] = [];
  if (deck.header.enabled && deck.header.text) parts.push(chromeText("header", place(deck.header)));
  if (deck.footer.enabled && deck.footer.text) parts.push(chromeText("footer", place(deck.footer)));
  if (visibleIndex >= 0 && !slide.hidePageNumber && deck.pageNumbers.enabled) {
    const numbers = place(deck.pageNumbers);
    parts.push(`<div class="slidepix-page-number" style="${attr(chromeBox(numbers, numbers.color, numbers.fontSize, numbers.align))}">${escapeHtml(formatPageLabel(numbers.format, visibleIndex, total))}</div>`);
    const bar = deck.pageNumbers.progress;
    if (bar.enabled && bar.thickness > 0 && bar.width > 0) {
      const ratio = Math.min(1, Math.max(0, (visibleIndex + 1) / Math.max(1, total)));
      const fitted = place({ x: bar.x, y: bar.y, width: bar.width, height: bar.thickness });
      parts.push(`<div class="slidepix-progress" style="${attr(`left:${fitted.x}px;top:${fitted.y}px;width:${fitted.width}px;height:${fitted.height}px`)}"><div class="slidepix-progress-fill" style="${attr(`width:${ratio * 100}%;background:${css(bar.color)}`)}"></div></div>`);
    }
  }
  if (slide.bibliography) {
    const bibliography = deck.bibliography;
    const body = bibliographyBody(citations, bibliography.format, bibliography.indent, Boolean(bibliography.file.trim() || bibliography.source.trim()));
    const paint = `color:${css(deck.theme.foreground)};font-family:${css(deck.theme.fontFamily)}`;
    const title = place(bibliography.titleBox);
    const list = place(bibliography.listBox);
    parts.push(`<div class="slidepix-bibliography" style="${attr(`${chromeBox(title, deck.theme.foreground, 48, "left")};font-weight:700;${paint}`)}">${escapeHtml(bibliography.title || "Bibliography")}</div>`);
    parts.push(`<div class="slidepix-citations" style="${attr(`${chromeBox(list, deck.theme.foreground, 28, "left")};${paint}`)}">${escapeHtml(body)}</div>`);
  }
  return parts.join("");
}

function chromeText(kind: "header" | "footer", item: Deck["header"]): string {
  return `<div class="slidepix-${kind}" style="${attr(chromeBox(item, item.color, item.fontSize, item.align))}">${escapeHtml(item.text)}</div>`;
}

function chromeBox(item: { x: number; y: number; width: number; height: number }, color: string, fontSize: number, align: string): string {
  return `left:${item.x}px;top:${item.y}px;width:${item.width}px;height:${item.height}px;color:${css(color)};font-size:${fontSize}px;text-align:${align}`;
}

function elementListFor(element: SlideElement, layoutElements: readonly SlideElement[], ownElements: readonly SlideElement[]): readonly SlideElement[] {
  return layoutElements.some((item) => item.id === element.id) ? layoutElements : ownElements;
}

function paintable(elements: readonly SlideElement[]): SlideElement[] {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const covered = (element: SlideElement): boolean => {
    const seen = new Set<string>();
    let parentId = element.parentId;
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = byId.get(parentId);
      if (!parent) return false;
      if (parent.hidden) return true;
      parentId = parent.parentId;
    }
    return false;
  };
  return elements.filter((element) => !element.hidden && !covered(element));
}

function renderElement(element: SlideElement, elements: readonly SlideElement[], resolveAsset: AssetResolver, citations: readonly Citation[], citationFormat: string, indent: number, components: Deck["components"], theme: Deck["theme"], idPrefix = "", morphScope: "layout" | "slide" | "component" = "slide"): string {
  const domId = `${idPrefix}${element.id}`;
  const morphKey = morphScope === "slide" ? morphMatchToken(element, elements) : `${morphScope}:${idPrefix}${morphMatchToken(element, elements)}`;
  const base = `left:${element.x}px;top:${element.y}px;width:${element.width}px;height:${element.height}px;transform:rotate(${element.rotation}deg);opacity:${element.opacity};z-index:${element.z}`;
  const common = `class="slidepix-element slidepix-${element.type}" data-element-id="${attr(domId)}" data-morph-key="${attr(morphKey)}" style="${attr(base)}"`;
  switch (element.type) {
    case "text": {
      const align = element.style.verticalAlign === "middle" ? "center" : element.style.verticalAlign === "bottom" ? "flex-end" : "flex-start";
      const style = `font-family:${css(element.style.fontFamily)};font-size:${element.style.fontSize}px;font-weight:${css(String(element.style.fontWeight))};color:${css(element.style.color)};text-align:${element.style.textAlign};line-height:${element.style.lineHeight};padding:${element.style.padding}px;justify-content:${align}`;
      return `<div ${common}><div class="slidepix-text-content" style="${attr(style)}">${renderMarkdown(expandCitationMarkers(element.markdown, citations, citationFormat, indent))}</div></div>`;
    }
    case "image":
      if (isPlaceholderImage(element)) return `<div ${common}><div class="slidepix-placeholder">${escapeHtml(element.placeholder?.prompt || "Image")}</div></div>`;
      return `<div ${common}>${imageMarkup(element, resolveAsset)}</div>`;
    case "html": {
      const youtube = youtubeEmbedSrc(element.html);
      if (youtube) return `<div ${common}><iframe class="slidepix-html-frame" title="${attr(element.alt || element.name || "YouTube")}" sandbox="${YOUTUBE_EMBED_SANDBOX}" src="${attr(youtube)}" allow="${YOUTUBE_EMBED_ALLOW}" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
      return `<div ${common}><iframe class="slidepix-html-frame" title="${attr(element.alt || element.name || "HTML embed")}" sandbox="${HTML_EMBED_SANDBOX}" srcdoc="${attr(htmlEmbedDocument(element.html))}"></iframe></div>`;
    }
    case "audio": {
      const display = element.playback.display ?? "controls";
      const autoplay = element.playback.mode === "autoplay" ? " autoplay" : "";
      const muted = element.playback.muted ? " muted" : "";
      const loop = element.playback.loop ? " loop" : "";
      const controls = display === "controls" && element.playback.controls ? " controls" : "";
      const icon = display === "icon" ? `<span class="slidepix-audio-icon" aria-hidden="true"></span>` : "";
      return `<div ${common} data-audio-display="${attr(display)}">${icon}<audio src="${attr(resolveAsset(element.src, element.storage))}" preload="metadata"${autoplay}${muted}${loop}${controls}></audio></div>`;
    }
    case "video": {
      const autoplay = element.playback.mode === "autoplay" ? " autoplay" : "";
      const muted = element.playback.muted ? " muted" : "";
      const loop = element.playback.loop ? " loop" : "";
      const controls = element.playback.controls ? " controls" : "";
      const poster = element.poster ? ` poster="${attr(resolveAsset(element.poster, element.posterStorage ?? "embedded"))}"` : "";
      return `<div ${common}><video src="${attr(resolveAsset(element.src, element.storage))}"${poster}${autoplay}${muted}${loop}${controls} playsinline style="${attr(`border-radius:${element.borderRadius}px`)}"></video></div>`;
    }
    case "manim":
      return `<div ${common}>${manimMarkup(element, resolveAsset)}</div>`;
    case "shape": {
      const clip = element.shape === "triangle" ? "clip-path:polygon(50% 0,100% 100%,0 100%);" : "";
      const radius = element.shape === "ellipse" ? "50%" : `${element.borderRadius}px`;
      const shadow = element.shadow.enabled ? `filter:drop-shadow(${element.shadow.offsetX}px ${element.shadow.offsetY}px ${element.shadow.blur}px ${css(element.shadow.color)});` : "";
      return `<div ${common}><div class="slidepix-shape-content" style="${attr(`${clip}${shadow}background:${css(element.fill)};border:${element.strokeWidth}px solid ${css(element.stroke)};border-radius:${radius}`)}"></div></div>`;
    }
    case "table": {
      const vertical = element.style.verticalAlign === "middle" ? "center" : element.style.verticalAlign === "bottom" ? "flex-end" : "flex-start";
      const rows = Array.from({ length: element.rows }, (_, row) => {
        const tag = element.headerRow && row === 0 ? "th" : "td";
        const fill = tag === "th" ? element.style.headerFill : element.style.cellFill;
        const cells = Array.from({ length: element.columns }, (_, column) => {
          const source = element.cells[row]?.[column] ?? "";
          const textAlign = tag === "th" ? "center" : element.style.textAlign;
          return `<${tag} style="${attr(`background:${css(fill)};border:${element.style.borderWidth}px solid ${css(element.style.borderColor)};padding:${element.style.padding}px;text-align:${textAlign}`)}"><div class="slidepix-table-cell" style="${attr(`justify-content:${vertical}`)}">${renderMarkdown(expandCitationMarkers(source, citations, citationFormat, indent))}</div></${tag}>`;
        }).join("");
        return `<tr>${cells}</tr>`;
      }).join("");
      const style = `font-family:${css(element.style.fontFamily)};font-size:${element.style.fontSize}px;font-weight:${css(String(element.style.fontWeight))};color:${css(element.style.color)}`;
      return `<div ${common}><table class="slidepix-table-content" style="${attr(style)}"><tbody>${rows}</tbody></table></div>`;
    }
    case "vector": {
      const markup = vectorMarkup(element);
      return `<div ${common}>${markup || `<div class="slidepix-placeholder">SVG</div>`}</div>`;
    }
    case "group":
      return `<div ${common}></div>`;
    case "chart":
      return `<div ${common}>${chartMarkup(element, elements.filter((item) => item.type === "table"))}</div>`;
    case "mermaid":
      return `<div ${common}>${mermaidMarkup(element.source, mermaidTheme(theme, element))}</div>`;
    case "counter": {
      const style = `font-family:${css(element.style.fontFamily)};font-size:${element.style.fontSize}px;font-weight:${css(String(element.style.fontWeight))};color:${css(element.style.color)};text-align:${element.style.textAlign}`;
      return `<div ${common}><div class="slidepix-counter" data-counter-id="${attr(element.id)}" data-value="${attr(String(element.value))}" data-authored-value="${attr(String(element.value))}" data-from="${attr(String(element.from))}" data-to="${attr(String(element.to))}" data-step="${attr(String(element.step))}" data-stages="${attr(element.stages.join(","))}" data-decimals="${attr(String(element.decimals))}" data-prefix="${attr(element.prefix)}" data-suffix="${attr(element.suffix)}" data-pad-width="${attr(String(element.padWidth))}" data-pad-align="${attr(element.padAlign)}" data-pad-zero="${element.padZero ? "1" : "0"}" data-curve="${attr(element.curve)}" data-motion="${attr(element.motion)}" data-bind-morph="${element.bindMorph ? "1" : "0"}" data-shown="${attr(counterLayout(element).text)}" style="${attr(style)}">${counterMarkup(element)}</div></div>`;
    }
    case "component": {
      const component = components[element.componentId];
      if (!component) return `<div ${common}><div class="slidepix-placeholder">Missing component</div></div>`;
      const sx = element.width / component.width;
      const sy = element.height / component.height;
      const inner = paintable(component.elements)
        .sort((a, b) => a.z - b.z)
        .map((child) => renderElement(child, component.elements, resolveAsset, citations, citationFormat, indent, components, theme, `${element.id}/`, "component"))
        .join("");
      return `<div ${common}><div class="slidepix-component-scale" style="${attr(`width:${component.width}px;height:${component.height}px;transform:scale(${sx},${sy});transform-origin:top left`)}">${inner}</div></div>`;
    }
  }
}

function manimMarkup(element: ManimElement, resolveAsset: AssetResolver): string {
  const media = element.outputMedia;
  if (media) {
    if (element.output === "image") {
      return `<div class="slidepix-image-clip slidepix-manim-still" style="${attr("border-radius:0;border:0")}"><img src="${attr(resolveAsset(media.src, media.storage))}" alt="${attr(element.alt ?? "")}" style="${attr("width:100%;height:100%;left:0;top:0;object-fit:contain")}"></div>`;
    }
    const autoplay = element.playback.mode === "autoplay" ? " autoplay" : "";
    const muted = element.playback.muted ? " muted" : "";
    const loop = element.playback.loop ? " loop" : "";
    const controls = element.playback.controls ? " controls" : "";
    return `<video src="${attr(resolveAsset(media.src, media.storage))}"${autoplay}${muted}${loop}${controls} playsinline style="width:100%;height:100%;object-fit:contain"></video>`;
  }
  const label = manimScriptFileLabel(element.script);
  return `<div class="slidepix-manim-placeholder"><span class="slidepix-manim-placeholder-label">${attr(label)}</span></div>`;
}

function imageMarkup(element: ImageElement, resolveAsset: AssetResolver): string {
  const crop = {
    width: Math.min(1, Math.max(1e-6, element.crop.width)),
    height: Math.min(1, Math.max(1e-6, element.crop.height)),
    x: 0,
    y: 0
  };
  crop.x = Math.min(Math.max(0, element.crop.x), 1 - crop.width);
  crop.y = Math.min(Math.max(0, element.crop.y), 1 - crop.height);
  const width = 100 / crop.width;
  const height = 100 / crop.height;
  const left = -(crop.x / crop.width) * 100;
  const top = -(crop.y / crop.height) * 100;
  const mask = roundedEdgeFadeMask(element.width, element.height, element.borderRadius, element.edgeFade);
  const fade = mask ? `-webkit-mask-image:${mask};mask-image:${mask};-webkit-mask-size:100% 100%;mask-size:100% 100%;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;` : "";
  return `<div class="slidepix-image-clip" style="${attr(`border-radius:${element.borderRadius}px;border:${element.border.width}px solid ${css(element.border.color)};${fade}`)}"><img src="${attr(resolveAsset(element.src, element.storage))}" alt="${attr(element.alt ?? "")}" style="${attr(`width:${width}%;height:${height}%;left:${left}%;top:${top}%`)}"></div>`;
}

function baseStyles(deck: Deck, mode: string, columns: number): string {
  const contact = mode === "contact";
  return `
@import url("data:text/css,");
*{box-sizing:border-box}html{-webkit-text-size-adjust:none;text-size-adjust:none}html,body{margin:0;background:${css(deck.theme.background)};color:${css(deck.theme.foreground)};font-family:${css(deck.theme.fontFamily)}}
main{${contact ? `display:grid;grid-template-columns:repeat(${columns},${deck.size.width}px);gap:32px;padding:32px;width:max-content` : ""}}
.slidepix-slide{position:relative;overflow:hidden;isolation:isolate;page-break-inside:avoid;break-inside:avoid}
.slidepix-element{position:absolute;transform-origin:center center;overflow:visible}
.slidepix-text-content{width:100%;height:100%;display:flex;flex-direction:column;overflow:visible;white-space:pre-wrap;tab-size:4}
.slidepix-text-content>*:first-child{margin-top:0}.slidepix-text-content>*:last-child{margin-bottom:0}
.slidepix-text-content p,.slidepix-text-content ul,.slidepix-text-content ol,.slidepix-text-content blockquote,.slidepix-table-cell p,.slidepix-table-cell ul,.slidepix-table-cell ol,.slidepix-table-cell blockquote{margin-top:.3em;margin-bottom:.3em}.slidepix-text-content p+ul,.slidepix-text-content p+ol,.slidepix-table-cell p+ul,.slidepix-table-cell p+ol{margin-top:0}.slidepix-text-content ul,.slidepix-text-content ol,.slidepix-table-cell ul,.slidepix-table-cell ol{padding-left:1.25em}
.slidepix-text-content h1,.slidepix-text-content h2,.slidepix-text-content h3{line-height:1.08;margin:.25em 0}.slidepix-text-content h1{font-size:1.3em}.slidepix-text-content h2{font-size:1.15em}.slidepix-text-content h3{font-size:1em}
.slidepix-table-content{width:100%;height:100%;border-collapse:collapse;table-layout:fixed}.slidepix-table-content tr{height:auto}.slidepix-table-content th,.slidepix-table-content td{overflow:hidden}.slidepix-table-cell{width:100%;height:100%;display:flex;flex-direction:column;overflow:hidden;white-space:pre-wrap;tab-size:4}.slidepix-table-cell>*:first-child{margin-top:0}.slidepix-table-cell>*:last-child{margin-bottom:0}
.slidepix-code{padding:.45em .6em;border-radius:.25em;background:#111827;color:#e2e8f0;white-space:pre-wrap;overflow:hidden}
.slidepix-code .hljs-keyword,.slidepix-code .hljs-selector-tag,.slidepix-code .hljs-literal{color:#c084fc}.slidepix-code .hljs-string,.slidepix-code .hljs-attr{color:#a7f3d0}.slidepix-code .hljs-number,.slidepix-code .hljs-symbol{color:#fbbf24}.slidepix-code .hljs-title,.slidepix-code .hljs-function .hljs-title{color:#7dd3fc}.slidepix-code .hljs-built_in,.slidepix-code .hljs-type{color:#f9a8d4}.slidepix-code .hljs-comment,.slidepix-code .hljs-quote{color:#94a3b8;font-style:italic}.slidepix-code .hljs-meta{color:#fb923c}.slidepix-code .hljs-variable,.slidepix-code .hljs-params{color:#e2e8f0}
.katex{display:inline-block;font-size:1em;white-space:nowrap}.katex-display{display:block;margin:.4em 0;text-align:center}.katex-html{display:none!important}.katex-mathml{display:inline-block}.katex-display .katex-mathml{display:block}.katex-mathml annotation{display:none}
.slidepix-image-clip,.slidepix-image-clip img,.slidepix-video video,.slidepix-shape-content{position:absolute;width:100%;height:100%}
.slidepix-image-clip{overflow:hidden}.slidepix-image-clip img{max-width:none;object-fit:fill}.slidepix-manim-still img{object-fit:contain}
.slidepix-video video,.slidepix-manim video{object-fit:contain}.slidepix-audio audio,.slidepix-html iframe{position:absolute;width:100%;height:100%;border:0;background:#fff}.slidepix-audio[data-audio-display="icon"] audio,.slidepix-audio[data-audio-display="hidden"] audio{opacity:0;pointer-events:none}.slidepix-audio[data-audio-display="hidden"]{opacity:0;pointer-events:none}.slidepix-audio-icon{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#f8fafc}.slidepix-audio-icon:before{content:"";width:0;height:0;border-style:solid;border-width:14px 0 14px 24px;border-color:transparent transparent transparent currentColor;margin-left:6px}.slidepix-audio-controls{position:absolute;inset:auto 8px 8px 8px;display:flex;gap:8px;align-items:center;padding:6px 8px;border-radius:6px;background:#0f172acc;color:#fff;z-index:1}.slidepix-audio-controls button,.slidepix-audio-controls input{accent-color:#93c5fd}.slidepix-audio-controls input{flex:1}.slidepix-manim-placeholder{position:absolute;inset:0;box-sizing:border-box;display:flex;align-items:center;justify-content:center;border:2px solid #64748b;background:#f1f5f9;color:#334155;text-align:center;padding:16px}.slidepix-manim-placeholder-label{display:block;max-width:100%;font-size:clamp(16px,2.8vmin,30px);font-weight:600;line-height:1.25;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-word}
.slidepix-shape-content{inset:0}
.slidepix-vector svg,.slidepix-chart,.slidepix-mermaid,.slidepix-mermaid>svg{width:100%;height:100%;display:block;overflow:visible}.slidepix-mermaid>svg{object-fit:contain}
.slidepix-counter{width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;font-variant-numeric:tabular-nums;white-space:pre}
.slidepix-counter-affix{white-space:pre}
.slidepix-counter-mark{display:inline-block;min-width:.35em;text-align:center}
.slidepix-counter-digit{display:inline-block;position:relative;overflow:hidden;height:1.15em;width:.62em;vertical-align:bottom;text-align:center}
.slidepix-counter-digit.is-pad{visibility:hidden}
.slidepix-counter-digit>span{display:block;position:absolute;left:0;right:0;top:0;text-align:center}
.slidepix-element.slidepix-component{overflow:hidden}.slidepix-component-scale{position:relative}
.slidepix-placeholder{position:absolute;inset:0;box-sizing:border-box;display:flex;align-items:center;justify-content:center;border:2px dashed #94a3b8;color:#64748b;font-size:24px;text-align:center;padding:12px}
.slidepix-page-number,.slidepix-header,.slidepix-footer,.slidepix-bibliography,.slidepix-citations{position:absolute;z-index:2147483646;display:flex;flex-direction:column;justify-content:center;white-space:pre-wrap;overflow:hidden;pointer-events:none}
.slidepix-citation-sup{font-size:.65em;line-height:0;vertical-align:super}.slidepix-citation-small{font-size:.75em}
.slidepix-bibliography,.slidepix-citations{justify-content:flex-start;line-height:1.35}
.slidepix-progress{position:absolute;z-index:2147483646;background:#e2e8f0;pointer-events:none;overflow:hidden}
.slidepix-progress-fill{height:100%}
${pageStyleRules(deck)}
@media print{html,body{background:transparent}.slidepix-slide{margin:0}}
	html.mode-present,html.mode-frame,body.mode-present,body.mode-frame{background:#000}
	.mode-present .slidepix-stage,.mode-frame .slidepix-stage{position:absolute;overflow:hidden;left:0;top:0}
	body.mode-present{overflow:hidden}.mode-present main{position:relative;width:100vw;height:100vh;overflow:hidden}.mode-present .slidepix-slide{display:none;position:absolute;left:0;top:0;transform-origin:top left}
	body.mode-present .slidepix-slide.active,.mode-present .slidepix-slide.transitioning{display:block}
	body.mode-frame{overflow:hidden}.mode-frame main{position:relative;width:100vw;height:100vh}.mode-frame .slidepix-slide{position:absolute;left:0;top:0;transform-origin:top left}.mode-frame .slidepix-slide:not(:first-of-type){display:none}
	`;
}

function pageStyleRules(deck: Deck): string {
  const sizes = new Map<string, { width: number; height: number }>();
  for (const slide of deck.slides) {
    const size = slideSize(deck.size, slide.orientation);
    sizes.set(`${size.width}x${size.height}`, size);
  }
  const named = [...sizes].map(([key, size]) => `@page slidepix-${key}{size:${size.width}px ${size.height}px;margin:0}`).join("");
  return `@page{size:${deck.size.width}px ${deck.size.height}px;margin:0}${named}`;
}

function frameScript(deck: Deck): string {
  return `<script>(function(){
const slide=document.querySelector('.slidepix-slide'),stage=document.querySelector('.slidepix-stage');
function fit(){if(!slide)return;const w=Number(slide.dataset.width)||${deck.size.width},h=Number(slide.dataset.height)||${deck.size.height};const k=Math.min(innerWidth/w,innerHeight/h),sw=w*k,sh=h*k;if(stage){stage.style.width=sw+'px';stage.style.height=sh+'px';stage.style.left=(innerWidth-sw)/2+'px';stage.style.top=(innerHeight-sh)/2+'px'}slide.style.transform='scale('+k+')';slide.style.left='0px';slide.style.top='0px'}
addEventListener('resize',fit);fit()
})();</script>`;
}

function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&]/g, (character) => (character === "<" ? "\\u003c" : character === ">" ? "\\u003e" : "\\u0026"));
}

function presentationScript(deck: Deck): string {
  const visible = deck.slides.filter((slide) => !slide.hidden);
  const transitions = scriptJson(visible.map((slide) => slide.transition));
  const timelines = scriptJson(visible.map((slide) => slide.timeline));
  const offsets = scriptJson(visible.map((slide) => animationOffsets(slide.timeline)));
  const morphStates = scriptJson(visible.map((slide) => slide.morphStates));
  const advances = scriptJson(visible.map((slide) => ({ mode: slide.advance, delayMs: slide.advanceDelayMs })));
  return `<script>(function(){
const slides=[...document.querySelectorAll('.slidepix-slide')],transitions=${transitions},timelines=${timelines},offsets=${offsets},morphStates=${morphStates},advances=${advances};let index=0,step=0,holds=[],transitionRun=0,timers=[];
function pageOf(node){const w=Number(node.dataset.width)||${deck.size.width},h=Number(node.dataset.height)||${deck.size.height};return {w,h}}
function fit(){const active=slides.find(s=>s.classList.contains('active'))||slides[0];if(!active)return;const size=pageOf(active),k=Math.min(innerWidth/size.w,innerHeight/size.h),w=size.w*k,h=size.h*k,stage=document.querySelector('.slidepix-stage');if(stage){stage.style.width=w+'px';stage.style.height=h+'px';stage.style.left=(innerWidth-w)/2+'px';stage.style.top=(innerHeight-h)/2+'px'}for(const s of slides)if(s.classList.contains('active')||s.classList.contains('transitioning')){const own=pageOf(s),sk=Math.min(innerWidth/own.w,innerHeight/own.h);s.style.transform='scale('+sk+')';s.style.left='0px';s.style.top='0px'}}
function rotation(e){const m=e.style.transform.match(/rotate\\(([-\\d.]+)deg\\)/);return Number(m?.[1]||0)}
${morphColorRuntime()}
function snapshot(slide){const map=new Map;if(!slide)return map;for(const e of slide.querySelectorAll('[data-morph-key]')){const image=e.querySelector('img'),clip=e.querySelector('.slidepix-image-clip');map.set(e.dataset.morphKey,{x:e.offsetLeft,y:e.offsetTop,width:e.offsetWidth,height:e.offsetHeight,rotation:rotation(e),opacity:getComputedStyle(e).opacity,image:image?{width:image.style.width,height:image.style.height,left:image.style.left,top:image.style.top}:null,radius:clip?.style.borderRadius,paint:readPaint(e)})}return map}
function morph(slide,from,transition){for(const e of slide.querySelectorAll('[data-morph-key]')){if(e.style.visibility==='hidden')continue;const prior=from.get(e.dataset.morphKey),duration=transition.durationMs||500,easing=transition.easing||'ease-in-out';if(!prior){e.animate([{opacity:0},{opacity:e.style.opacity||1}],{duration,easing});continue}const sx=prior.width/Math.max(1,e.offsetWidth),sy=prior.height/Math.max(1,e.offsetHeight),dx=prior.x+prior.width/2-(e.offsetLeft+e.offsetWidth/2),dy=prior.y+prior.height/2-(e.offsetTop+e.offsetHeight/2),targetRotation=rotation(e);e.animate([{transform:'translate('+dx+'px,'+dy+'px) rotate('+prior.rotation+'deg) scale('+sx+','+sy+')',opacity:prior.opacity},{transform:'translate(0,0) rotate('+targetRotation+'deg) scale(1,1)',opacity:e.style.opacity||1}],{duration,easing});const image=e.querySelector('img');if(image&&prior.image)image.animate([prior.image,{width:image.style.width,height:image.style.height,left:image.style.left,top:image.style.top}],{duration,easing});const clip=e.querySelector('.slidepix-image-clip');if(clip&&prior.radius)clip.animate([{borderRadius:prior.radius},{borderRadius:clip.style.borderRadius}],{duration,easing});if(prior.paint)animatePaint(e,prior.paint,duration,easing)}}
function cancelAnimations(slide){if(!slide)return;for(const e of slide.querySelectorAll('[data-element-id], .slidepix-text-content, .slidepix-shape-content, .slidepix-image-clip, .slidepix-table-content, .slidepix-table-content th, .slidepix-table-content td, .slidepix-vector-stroke, .slidepix-vector-head'))for(const animation of e.getAnimations?.()||[])animation.cancel()}
function clearTimers(){for(const id of timers){clearTimeout(id);cancelAnimationFrame(id)}timers=[]}
function applyPoses(slide,poses){if(!slide||!poses)return;for(const e of slide.querySelectorAll('[data-element-id]')){const pose=poses[e.dataset.elementId];if(!pose)continue;e.style.left=pose.x+'px';e.style.top=pose.y+'px';e.style.width=pose.width+'px';e.style.height=pose.height+'px';e.style.opacity=String(pose.opacity??1);e.style.transform='rotate('+(pose.rotation||0)+'deg)';const counter=e.querySelector('.slidepix-counter[data-counter-id]');if(counter&&counter.dataset.bindMorph==='1'&&pose.value!=null)paintCounter(counter,pose.value);const audio=e.querySelector('audio');if(audio&&pose.audioPlay===true)audio.play().catch(()=>{});if(audio&&pose.audioPlay===false)audio.pause()}}
function counterCounted(node){return (timelines[index]||[]).some(a=>a.effect==='count'&&a.targetElementId===node.dataset.counterId)}
function implicitCounters(){return [...(slides[index]?.querySelectorAll('.slidepix-counter[data-counter-id]')||[])].filter(node=>!counterCounted(node)&&node.dataset.bindMorph!=='1')}
function implicitCount(node){return {effect:'count',targetElementId:node.dataset.counterId,countMode:countModeOf(node,{}),countCurve:node.dataset.curve||'linear',countMotion:node.dataset.motion||'pulse',durationMs:400}}
function implicitOpen(){return implicitCounters().some(node=>{const a=implicitCount(node);return Number(node.dataset.value)!==countFinal(node,a)})}
function playImplicit(){const next=[];for(const node of implicitCounters()){const a=implicitCount(node);if(Number(node.dataset.value)===countFinal(node,a))continue;playCount(a,0,400);if(countUnfinished(a))next.push(a)}holds=next}
function counterStart(node){const pose=morphStates[index]?.[0]?.poses?.[node.dataset.counterId];if(node.dataset.bindMorph==='1'&&pose&&pose.value!=null)return pose.value;const stages=(node.dataset.stages||'').split(',').filter(Boolean).map(Number);if(!counterCounted(node)&&node.dataset.bindMorph!=='1'&&stages.length){const authored=Number(node.dataset.authoredValue);if(stages.indexOf(authored)>=0&&authored!==stages[stages.length-1])return authored;return stages[0]}if(counterCounted(node)||node.dataset.bindMorph!=='1')return Number(node.dataset.from)||0;const value=Number(node.dataset.authoredValue);return Number.isFinite(value)?value:0}
function reset(){clearTimers();step=0;holds=[];const s=slides[index],line=timelines[index]||[],initial=new Map;cancelAnimations(s);applyPoses(s,morphStates[index]?.[0]?.poses);for(const a of line){if(a.phase==='entrance'&&a.effect!=='count')initial.set(a.targetElementId,false);else if(!initial.has(a.targetElementId))initial.set(a.targetElementId,a.phase==='exit'||a.effect==='count')}for(const a of line)if(a.effect==='count')initial.set(a.targetElementId,true);for(const [id,visible] of initial){const e=s?.querySelector('[data-element-id="'+CSS.escape(id)+'"]');if(e)e.style.visibility=visible?'visible':'hidden'}for(const node of s?.querySelectorAll('.slidepix-counter[data-counter-id]')||[])paintCounter(node,counterStart(node),'none')}
function finish(){clearTimers();holds=[];const s=slides[index],line=timelines[index]||[];cancelAnimations(s);let last=0;for(const node of s?.querySelectorAll('.slidepix-counter[data-counter-id]')||[])paintCounter(node,counterStart(node),'none');for(const a of line){const e=s?.querySelector('[data-element-id="'+CSS.escape(a.targetElementId)+'"]');if(e)e.style.visibility=a.phase==='exit'?'hidden':'visible';if(a.effect==='morph')last=a.morphTo||0;if(a.effect==='count'){const node=e?.querySelector('.slidepix-counter[data-counter-id]');if(node)paintCounter(node,countFinal(node,a),'none')}}for(const node of implicitCounters())paintCounter(node,countFinal(node,implicitCount(node)),'none');applyPoses(s,morphStates[index]?.[last]?.poses);step=line.length}
function pauseVideos(slide){if(!slide)return;for(const media of slide.querySelectorAll('video,audio'))media.pause()}
function bindAudioControls(slide){if(!slide)return;for(const host of slide.querySelectorAll('.slidepix-audio')){if(host.dataset.audioDisplay==='hidden'||host.dataset.controlsBound==='1')continue;const audio=host.querySelector('audio');if(!audio)continue;const icon=host.dataset.audioDisplay==='icon';if(!icon&&!audio.hasAttribute('controls'))continue;host.dataset.controlsBound='1';audio.controls=false;audio.style.pointerEvents='none';audio.preload='metadata';let pending=null,seeking=false;const duration=()=>Number.isFinite(audio.duration)&&audio.duration>0?audio.duration:0;const applySeek=()=>{if(pending==null)return;const total=duration();if(!total)return;audio.currentTime=pending*total;pending=null};const seekTo=ratio=>{pending=Math.min(1,Math.max(0,ratio));applySeek()};audio.addEventListener('loadedmetadata',applySeek);audio.addEventListener('play',applySeek);if(icon){host.style.cursor='pointer';host.addEventListener('click',event=>{event.stopPropagation();if(audio.paused)audio.play().catch(()=>{});else audio.pause()});continue}const bar=document.createElement('div');bar.className='slidepix-audio-controls';const play=document.createElement('button');play.type='button';play.textContent='Play';const seek=document.createElement('input');seek.type='range';seek.min='0';seek.max='1000';seek.value='0';const stop=event=>event.stopPropagation();bar.addEventListener('pointerdown',stop);bar.addEventListener('click',stop);play.addEventListener('click',event=>{event.stopPropagation();applySeek();if(audio.paused)audio.play().catch(()=>{});else audio.pause()});const onSeek=event=>{event.stopPropagation();seeking=true;seekTo(Number(seek.value)/1000)};seek.addEventListener('input',onSeek);seek.addEventListener('change',event=>{onSeek(event);seeking=false});audio.addEventListener('play',()=>{play.textContent='Pause'});audio.addEventListener('pause',()=>{play.textContent='Play'});audio.addEventListener('timeupdate',()=>{if(seeking||pending!=null)return;const total=duration();if(total)seek.value=String(Math.round(audio.currentTime/total*1000))});bar.append(play,seek);host.append(bar)}}
function syncVideos(){slides.forEach((slide,slideIndex)=>{bindAudioControls(slide);for(const media of slide.querySelectorAll('video,audio')){if(slideIndex!==index){media.pause();continue}if(media.hasAttribute('autoplay'))media.play().catch(()=>{})}})}
function curveAt(t,curve){t=Math.min(1,Math.max(0,t));return curve==='ease-in'?t*t:curve==='ease-out'?1-(1-t)*(1-t):t}
function counterSpec(node){const decimals=Math.max(0,Math.min(6,Number(node.dataset.decimals)||0)),align=node.dataset.padAlign||'right',zero=node.dataset.padZero==='1';let width=Math.max(0,Number(node.dataset.padWidth)||0);if(!width){const vals=[node.dataset.from,node.dataset.to,node.dataset.authoredValue,node.dataset.value].concat((node.dataset.stages||'').split(','));width=1;for(const raw of vals){if(raw==null||raw==='')continue;const n=Number(raw);if(!Number.isFinite(n))continue;width=Math.max(width,Math.abs(Number(n.toFixed(decimals))).toFixed(decimals).length+(n<0?1:0))}}return {decimals,zero,width,align,prefix:node.dataset.prefix||'',suffix:node.dataset.suffix||''}}
function formatBody(value,spec){const rounded=Number(Number(value).toFixed(spec.decimals)),raw=rounded.toFixed(spec.decimals);if(spec.width<=raw.length)return raw;if(spec.align==='left')return raw.padEnd(spec.width,' ');if(spec.align==='center'){const extra=spec.width-raw.length,left=Math.floor(extra/2);return ' '.repeat(left)+raw+' '.repeat(extra-left)}if(spec.zero&&raw.charAt(0)==='-')return '-'+raw.slice(1).padStart(spec.width-1,'0');return raw.padStart(spec.width,spec.zero?'0':' ')}
function formatCount(node,value){const spec=counterSpec(node);return spec.prefix+formatBody(value,spec)+spec.suffix}
function glyphNode(character){const cell=document.createElement('span');if(character===' '){cell.className='slidepix-counter-digit is-pad';cell.textContent='0';return cell}if(character==='.'||character==='-'){cell.className='slidepix-counter-mark';cell.textContent=character;return cell}cell.className='slidepix-counter-digit';cell.textContent=character;return cell}
function paintGlyph(cell,character,motion,slideMs){const wasPad=cell.classList.contains('is-pad'),pad=character===' ',next=pad?'0':character,prev=wasPad?'':cell.dataset.glyph||cell.textContent||'';cell.className=pad?'slidepix-counter-digit is-pad':character==='.'||character==='-'?'slidepix-counter-mark':'slidepix-counter-digit';cell.dataset.glyph=next;if(character==='.'||character==='-'||!motion||motion==='none'||(prev===next&&!wasPad&&!pad)){cell.replaceChildren();cell.textContent=next;return}if(pad&&!wasPad&&motion==='slide'){cell.replaceChildren();cell.textContent=next;return}if(motion!=='slide'){cell.replaceChildren();cell.textContent=next;return}const outgoing=document.createElement('span'),incoming=document.createElement('span');outgoing.textContent=prev;incoming.textContent=pad?'':next;cell.replaceChildren(outgoing,incoming);outgoing.animate([{transform:'translateY(0)',opacity:1},{transform:'translateY(100%)',opacity:0}],{duration:slideMs,easing:'ease-in',fill:'forwards'});incoming.animate([{transform:'translateY(-100%)',opacity:0},{transform:'translateY(0)',opacity:1}],{duration:slideMs,easing:'ease-out',fill:'forwards'});timers.push(setTimeout(()=>{if(cell.dataset.glyph===next){cell.replaceChildren();cell.textContent=next}},slideMs))}
function paintCounter(node,value,motion,slideMs){if(!node)return;const spec=counterSpec(node),body=formatBody(value,spec),next=spec.prefix+body+spec.suffix,prev=node.dataset.shown||'';node.dataset.value=String(value);if(node.dataset.layout&&prev===next)return;node.dataset.shown=next;const key=spec.width+':'+spec.align+':'+spec.prefix+':'+spec.suffix+':'+spec.decimals;if(node.dataset.layout!==key){node.replaceChildren();if(spec.prefix){const affix=document.createElement('span');affix.className='slidepix-counter-affix';affix.textContent=spec.prefix;node.append(affix)}for(const character of body)node.append(glyphNode(character));if(spec.suffix){const affix=document.createElement('span');affix.className='slidepix-counter-affix';affix.textContent=spec.suffix;node.append(affix)}node.dataset.layout=key;for(const cell of node.querySelectorAll('.slidepix-counter-digit,.slidepix-counter-mark'))cell.dataset.glyph=cell.classList.contains('is-pad')?'':cell.textContent||'';if(!motion||motion==='none'||prev===next)return}const glyphs=[...body],cells=[...node.querySelectorAll('.slidepix-counter-digit,.slidepix-counter-mark')];if(cells.length!==glyphs.length){node.dataset.layout='';paintCounter(node,value,'none',slideMs);return}for(let i=0;i<glyphs.length;i++)paintGlyph(cells[i],glyphs[i],prev===next?'none':motion,slideMs||280);if(motion==='pulse'&&prev!==next)node.animate([{transform:'scale(1)'},{transform:'scale(1.16)',offset:.45},{transform:'scale(1)'}],{duration:280,easing:'ease-out'})}
function countTarget(node,a){const value=Number(node.dataset.value)||0,to=Number(node.dataset.to)||0,step=a.countBy!=null?Number(a.countBy):Number(node.dataset.step)||1,stages=(node.dataset.stages||'').split(',').filter(Boolean).map(Number),mode=a.countMode||(node.dataset.bindMorph==='1'?'state':stages.length?'stages':'step');if(mode==='to'&&a.countTo!=null)return Number(a.countTo);if(mode==='stages'){const list=stages.length?stages:[Number(node.dataset.from)||0,to];let at=a.countStage;if(at==null){const current=list.indexOf(value);at=current<0?0:Math.min(list.length-1,current+1)}return list[Math.min(list.length-1,Math.max(0,at))]??value}if(mode==='state'){const pose=morphStates[index]?.[a.morphTo??1]?.poses?.[a.targetElementId];return pose&&pose.value!=null?pose.value:to}const next=value+step;return step>=0?Math.min(to,next):Math.max(to,next)}
function countModeOf(node,a){const stages=(node.dataset.stages||'').split(',').filter(Boolean);return a.countMode||(node.dataset.bindMorph==='1'?'state':stages.length?'stages':'step')}
function countFinal(node,a){const mode=countModeOf(node,a),to=Number(node.dataset.to)||0;if(mode==='step')return to;if(mode==='stages'){const list=(node.dataset.stages||'').split(',').filter(Boolean).map(Number),stages=list.length?list:[Number(node.dataset.from)||0,to];return stages[stages.length-1]??to}return countTarget(node,a)}
function countUnfinished(a){const s=slides[index],e=s?.querySelector('[data-element-id="'+CSS.escape(a.targetElementId)+'"]'),node=e?.querySelector('.slidepix-counter[data-counter-id]');if(!node)return false;const mode=countModeOf(node,a);if(mode!=='step'&&mode!=='stages')return false;return countTarget(node,a)!==countFinal(node,a)}
function playCount(a,delay,duration){const s=slides[index],e=s?.querySelector('[data-element-id="'+CSS.escape(a.targetElementId)+'"]'),node=e?.querySelector('.slidepix-counter[data-counter-id]');if(!node)return 0;const from=Number(node.dataset.value)||0,to=countTarget(node,a),curve=a.countCurve||node.dataset.curve||'linear',motion=(a.countMotion&&a.countMotion!=='pulse'?a.countMotion:null)||node.dataset.motion||a.countMotion||'pulse',slideMs=Math.max(180,Math.min(280,duration||280));timers.push(setTimeout(()=>{if(a.phase==='entrance'&&e)e.style.visibility='visible';const start=performance.now();const tick=(now)=>{const t=duration<=0?1:Math.min(1,(now-start)/duration),value=from+(to-from)*curveAt(t,curve);paintCounter(node,value,motion==='slide'?'slide':t<1?'none':motion,slideMs);if(t<1)timers.push(requestAnimationFrame(tick));else paintCounter(node,to,motion,slideMs)};timers.push(requestAnimationFrame(tick))},delay));return delay+duration}
function play(a,offset){const s=slides[index],delay=(a.delayMs||0)+offset,duration=a.durationMs||0;if(a.effect==='morph'){timers.push(setTimeout(()=>{const before=snapshot(s);applyPoses(s,morphStates[index]?.[a.morphTo||0]?.poses);morph(s,before,{durationMs:duration,easing:a.easing||'ease-in-out'})},delay));return delay+duration}if(a.effect==='count')return playCount(a,delay,duration);const e=s?.querySelector('[data-element-id="'+CSS.escape(a.targetElementId)+'"]');if(!e)return 0;const fly=a.direction==='right'?['40px','0']:a.direction==='up'?['0','40px']:a.direction==='down'?['0','-40px']:['-40px','0'],hidden=a.effect==='fly'?{opacity:0,translate:fly.join(' ')}:{opacity:0},shown={opacity:1,translate:'0 0'};const turn=rotation(e),popIn=[{opacity:0,transform:'rotate('+turn+'deg) scale(0.62)'},{opacity:1,transform:'rotate('+turn+'deg) scale(1.16)',offset:0.65},{opacity:1,transform:'rotate('+turn+'deg) scale(1)'}],popOut=[{opacity:1,transform:'rotate('+turn+'deg) scale(1)'},{opacity:1,transform:'rotate('+turn+'deg) scale(1.16)',offset:0.35},{opacity:0,transform:'rotate('+turn+'deg) scale(0.62)'}],frames=a.effect==='pop'?(a.phase==='exit'?popOut:popIn):a.phase==='exit'?[shown,hidden]:[a.effect==='appear'?{}:hidden,shown];timers.push(setTimeout(()=>{if(a.phase==='entrance')e.style.visibility='visible';e.animate(frames,{duration,easing:a.easing||'ease-out',fill:'both'}).finished.then(()=>{if(a.phase==='exit')e.style.visibility='hidden';else if(a.effect==='pop')e.style.transform='rotate('+turn+'deg)'})},delay));return delay+duration}
function maybeChain(){const next=advances[index+1];if(!next||next.mode!=='afterPrevious'||step<(timelines[index]||[]).length||implicitOpen())return;const from=index;timers.push(setTimeout(()=>{if(index!==from)return;show(from+1);if((timelines[index]||[]).length)advance()},next.delayMs||0))}
function advance(){const line=timelines[index]||[],offs=offsets[index]||[];if(holds.length){for(const current of holds)play(current,0);holds=holds.filter(countUnfinished);return true}if(step>=line.length){if(implicitOpen()){playImplicit();return true}maybeChain();return false}do{const current=line[step];play(current,offs[step]||0);if(current.effect==='count'&&countUnfinished(current))holds.push(current);step++}while(step<line.length&&line[step].trigger!=='onClick');if(step>=line.length)maybeChain();return true}
function complete(){const line=timelines[index]||[];if(step>=line.length&&!implicitOpen())return false;finish();return true}
function stopSlideTransitions(){clearTimers();transitionRun++;for(const s of slides){for(const animation of s.getAnimations?.()||[])animation.cancel();s.classList.remove('transitioning');s.style.zIndex=''}}
function keepTransitionSlides(current,previous){current.classList.add('transitioning');current.style.zIndex='1';if(previous){previous.classList.add('transitioning');previous.style.zIndex='0'}}
function settleTransition(run,current,previous,animations){Promise.allSettled(animations.map(animation=>animation.finished)).then(()=>{if(run!==transitionRun)return;current.classList.remove('transitioning');current.style.zIndex='';if(previous){previous.classList.remove('transitioning');previous.style.zIndex=''}})}
function reverseSlide(type){return type==='slide-left'?'slide-right':type==='slide-right'?'slide-left':type==='slide-up'?'slide-down':type==='slide-down'?'slide-up':type}
function slideShift(type,node){const direction=type.slice(6),own=pageOf(node),sk=Math.min(innerWidth/own.w,innerHeight/own.h)||1,stage=document.querySelector('.slidepix-stage'),spanX=(stage?.offsetWidth||own.w*sk)/sk,spanY=(stage?.offsetHeight||own.h*sk)/sk;return direction==='left'?[-spanX,0]:direction==='right'?[spanX,0]:direction==='up'?[0,-spanY]:[0,spanY]}
function slideTransition(current,previous,transition){const run=transitionRun,[x,y]=slideShift(transition.type,current),duration=transition.durationMs||0,easing=transition.easing||'ease-in-out',base=current.style.transform;keepTransitionSlides(current,previous);const animations=[current.animate([{transform:base+' translate('+x+'px,'+y+'px)'},{transform:base}],{duration,easing})];if(previous){const priorBase=previous.style.transform,[px,py]=slideShift(reverseSlide(transition.type),previous);animations.push(previous.animate([{transform:priorBase},{transform:priorBase+' translate('+px+'px,'+py+'px)'}],{duration,easing}))}settleTransition(run,current,previous,animations)}
	function show(next,animationState='initial'){const bounded=Math.max(0,Math.min(slides.length-1,next)),active=slides[index]?.classList.contains('active');if(bounded===index&&active){animationState==='final'?finish():reset();syncVideos();fit();return}const previous=active?slides[index]:null,before=snapshot(previous),fromIndex=index;pauseVideos(previous);stopSlideTransitions();index=bounded;slides.forEach((s,i)=>s.classList.toggle('active',i===index));const incoming=transitions[index]||{type:'none',durationMs:0},traversed=transitions[fromIndex],t=previous&&bounded<fromIndex&&traversed&&String(traversed.type||'').startsWith('slide-')?Object.assign({},traversed,{type:reverseSlide(traversed.type)}):incoming,s=slides[index];animationState==='final'?finish():reset();fit();if(t.type==='morph')morph(s,before,t);else if(t.type==='fade')s.animate([{opacity:0},{opacity:1}],{duration:t.durationMs,easing:t.easing});else if(t.type.startsWith('slide-'))slideTransition(s,previous,t);if(animationState!=='final'&&bounded>fromIndex&&advances[index]?.mode==='afterPrevious'&&(timelines[index]||[]).length)advance();else if(animationState!=='final')maybeChain();syncVideos()}
window.slidepixShow=show;window.slidepixAdvance=advance;window.slidepixComplete=complete;window.slidepixHtmlHold=false;addEventListener('pointerover',e=>{window.slidepixHtmlHold=Boolean(e.target.closest?.('iframe.slidepix-html-frame,.slidepix-html'))},true);addEventListener('resize',fit);addEventListener('visibilitychange',()=>{if(document.hidden)slides.forEach(pauseVideos);else syncVideos()});addEventListener('keydown',e=>{if(e.key==='f')document.documentElement.requestFullscreen?.()});show(0)
})();</script>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character] ?? character);
}

const attr = escapeHtml;
function css(value: string): string {
  return value.replace(/[;{}<>]/g, "").replace(/[\n\r]/g, " ");
}

function cssUrl(value: string): string {
  return encodeURI(value).replaceAll("'", "%27").replaceAll("(", "%28").replaceAll(")", "%29");
}

function token(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}
