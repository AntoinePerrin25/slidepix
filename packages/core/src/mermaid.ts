/** Mermaid diagrams rendered to SVG by Pele, then fitted to the element box. */

import { render } from "pele";
import { fitRootSvgToBox, isSafeGeneratedSvg } from "./vector.js";

export type MermaidTheme = { background: string; foreground: string; accent: string };

export const MERMAID_STARTER = "flowchart TD\n  Start --> Finish";

export function mermaidSvg(source: string): string {
  const text = source.trim();
  if (!text) return "";
  try {
    const svg = render(text).svg;
    return isSafeGeneratedSvg(svg) ? fitDiagram(svg) : "";
  } catch {
    return "";
  }
}

export function mermaidTheme(theme: MermaidTheme | undefined, element?: { background?: string; foreground?: string; accent?: string }): MermaidTheme | undefined {
  if (!theme && !element?.background && !element?.foreground && !element?.accent) return undefined;
  return {
    background: element?.background || theme?.background || "#ffffff",
    foreground: element?.foreground || theme?.foreground || "#111827",
    accent: element?.accent || theme?.accent || "#2563eb"
  };
}

export function mermaidMarkup(source: string, theme?: MermaidTheme): string {
  const text = source.trim();
  if (!text) return `<div class="slidepix-placeholder">Mermaid</div>`;
  try {
    const svg = render(text).svg;
    if (!isSafeGeneratedSvg(svg)) return placeholder("This diagram could not be drawn safely.");
    const vars = theme
      ? `--pele-bg:${css(theme.background)};--pele-fg:${css(theme.foreground)};--pele-accent:${css(theme.accent)};--pele-series-1:${css(theme.accent)};`
      : "";
    return `<div class="slidepix-mermaid" style="${vars}">${fitDiagram(svg)}</div>`;
  } catch (error) {
    const message = error instanceof Error ? error.message.split("\n")[0] ?? "Invalid diagram" : "Invalid diagram";
    return placeholder(message);
  }
}

function fitDiagram(svg: string): string {
  const fitted = fitRootSvgToBox(svg);
  return /preserveAspectRatio=/i.test(fitted) ? fitted : fitted.replace(/<svg\b/i, '<svg preserveAspectRatio="xMidYMid meet"');
}

function placeholder(message: string): string {
  return `<div class="slidepix-placeholder">${escapeHtml(message)}</div>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character] ?? character);
}

function css(value: string): string {
  return value.replace(/[;{}<>]/g, "").replace(/[\n\r]/g, " ");
}
