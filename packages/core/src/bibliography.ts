export const CHICAGO_CITATION_FORMAT = "#indent@author (@year). @title. @url.";
export const CHICAGO_INLINE_FORMAT = "(@shortauthor @year)";

export const CITATION_CHEAT_SHEET = [
  "Write [@citation-key] in any slide text. It becomes a short author-date, such as (Smith and Johnson 2024).",
  "Tag one slide as the bibliography. It lists every entry from the reference file, using the format below.",
  "Tokens: @author @shortauthor @number @year @date @title @url @doi @journal @booktitle @publisher @eprint @key.",
  "@author keeps the names written in the file. @shortauthor keeps the family name only, so Smith, John R. and Johnson, Mary L. becomes Smith and Johnson.",
  "@number is the entry position. #sup{...} draws that part as a small superscript, and #small{...} draws it smaller.",
  "#indent inserts the indent setting. 4 means four spaces.",
  "Example: - @author (@date) : @title. @url.",
  "Chicago author-date is the default: #indent@author (@year). @title. @url."
].join(" ");

export type Citation = {
  key: string;
  type: string;
  fields: Record<string, string>;
};

export type BibliographyChoice = "ours" | "theirs" | "base";

export type BibliographyMergeConflict = {
  key: string;
  base: string;
  ours: string;
  theirs: string;
};

/** Combine citation entries by key. A key changed on only one side is kept. Both sides changing the same key is a conflict. `@string`, `@preamble`, and `@comment` blocks stay in the merged text. */
export function mergeBibliographySources(
  base: string,
  ours: string,
  theirs: string,
  choices: ReadonlyMap<string, BibliographyChoice> = new Map()
): { text: string; conflicts: BibliographyMergeConflict[] } {
  const baseEntries = entriesByKey(base);
  const ourEntries = entriesByKey(ours);
  const theirEntries = entriesByKey(theirs);
  const baseExtras = extrasById(base);
  const ourExtras = extrasById(ours);
  const theirExtras = extrasById(theirs);
  const conflicts: BibliographyMergeConflict[] = [];
  const chosenExtras: string[] = [];
  for (const key of orderedKeys(baseExtras, ourExtras, theirExtras)) {
    const baseBlock = baseExtras.get(key)?.raw ?? "";
    const ourBlock = ourExtras.get(key)?.raw ?? "";
    const theirBlock = theirExtras.get(key)?.raw ?? "";
    const selected = selectBibliographyEntry(baseBlock, ourBlock, theirBlock, choices.get(key));
    if (selected.conflict) conflicts.push({ key, base: baseBlock, ours: ourBlock, theirs: theirBlock });
    const raw = selected.side === "base" ? baseBlock : selected.side === "theirs" ? theirBlock : ourBlock;
    if (raw) chosenExtras.push(raw);
  }
  const keys = orderedKeys(baseEntries, ourEntries, theirEntries);
  const chosen: Citation[] = [];
  for (const key of keys) {
    const baseBlock = blockOf(baseEntries.get(key));
    const ourBlock = blockOf(ourEntries.get(key));
    const theirBlock = blockOf(theirEntries.get(key));
    const selected = selectBibliographyEntry(baseBlock, ourBlock, theirBlock, choices.get(key));
    if (selected.conflict) conflicts.push({ key, base: baseBlock, ours: ourBlock, theirs: theirBlock });
    const entry = selected.side === "base" ? baseEntries.get(key) : selected.side === "theirs" ? theirEntries.get(key) : ourEntries.get(key);
    if (entry) chosen.push(entry);
  }
  const text = [chosenExtras.join("\n\n"), serializeBibliography(chosen)].filter(Boolean).join("\n\n");
  const baseSame = sameEntries(baseEntries, ourEntries) && sameEntries(baseEntries, theirEntries) && sameExtras(baseExtras, ourExtras) && sameExtras(baseExtras, theirExtras);
  if (!conflicts.length && baseSame) return { text: base, conflicts };
  if (!conflicts.length && sameEntries(baseEntries, ourEntries) && sameExtras(baseExtras, ourExtras)) return { text: theirs, conflicts };
  if (!conflicts.length && sameEntries(baseEntries, theirEntries) && sameExtras(baseExtras, theirExtras)) return { text: ours, conflicts };
  return { text, conflicts };
}

export function serializeBibliography(entries: readonly Citation[]): string {
  return entries.map(bibliographyEntryBlock).filter(Boolean).join("\n\n");
}

export function bibliographyEntryBlock(entry: Citation): string {
  const fields = Object.entries(entry.fields).map(([name, value]) => `  ${name}={${value}}`);
  return `@${entry.type}{${entry.key}${fields.length ? `,\n${fields.join(",\n")}` : ""}\n}`;
}

function selectBibliographyEntry(base: string, ours: string, theirs: string, choice: BibliographyChoice | undefined): { side: "base" | "ours" | "theirs"; conflict: boolean } {
  if (ours === theirs) return { side: "ours", conflict: false };
  if (ours === base) return { side: "theirs", conflict: false };
  if (theirs === base) return { side: "ours", conflict: false };
  if (choice === "theirs") return { side: "theirs", conflict: false };
  if (choice === "ours") return { side: "ours", conflict: false };
  if (choice === "base") return { side: "base", conflict: false };
  return { side: "ours", conflict: true };
}

function entriesByKey(source: string): Map<string, Citation> {
  const entries = new Map<string, Citation>();
  for (const entry of parseBibliography(source)) entries.set(entry.key, entry);
  return entries;
}

function blockOf(entry: Citation | undefined): string {
  return entry ? bibliographyEntryBlock(entry) : "";
}

function sameEntries(left: Map<string, Citation>, right: Map<string, Citation>): boolean {
  if (left.size !== right.size) return false;
  for (const [key, entry] of left) if (blockOf(entry) !== blockOf(right.get(key))) return false;
  return true;
}

function sameExtras(left: Map<string, BibRecord>, right: Map<string, BibRecord>): boolean {
  if (left.size !== right.size) return false;
  for (const [key, record] of left) if (record.raw !== right.get(key)?.raw) return false;
  return true;
}

function orderedKeys(...maps: Map<string, unknown>[]): string[] {
  const keys: string[] = [];
  for (const map of maps) for (const key of map.keys()) if (!keys.includes(key)) keys.push(key);
  return keys;
}

type BibRecord = { id: string; raw: string; citation?: Citation };

function scanBibliography(source: string): BibRecord[] {
  const records: BibRecord[] = [];
  let index = 0;
  while (index < source.length) {
    const at = source.indexOf("@", index);
    if (at < 0) break;
    if (source[at - 1] === "\\") {
      index = at + 1;
      continue;
    }
    let cursor = at + 1;
    while (cursor < source.length && /[A-Za-z]/.test(source[cursor] ?? "")) cursor += 1;
    const type = source.slice(at + 1, cursor).toLowerCase();
    while (cursor < source.length && /\s/.test(source[cursor] ?? "")) cursor += 1;
    if (source[cursor] !== "{") {
      index = Math.max(cursor, at + 1);
      continue;
    }
    const body = readBrace(source, cursor);
    if (!body) break;
    const raw = source.slice(at, body.end);
    index = body.end;
    if (!type) continue;
    if (type === "comment" || type === "preamble" || type === "string") {
      records.push({ id: extraId(type, body.text), raw });
      continue;
    }
    const comma = body.text.indexOf(",");
    if (comma < 0) continue;
    const key = body.text.slice(0, comma).trim();
    if (!key) continue;
    records.push({ id: key, raw, citation: { key, type, fields: parseFields(body.text.slice(comma + 1)) } });
  }
  return records;
}

function extraId(type: string, body: string): string {
  if (type === "string") {
    const name = body.match(/^\s*([A-Za-z0-9_.:-]+)/)?.[1]?.toLowerCase() ?? body.trim();
    return `string:${name}`;
  }
  return `${type}:${body.trim()}`;
}

export function parseBibliography(source: string): Citation[] {
  return scanBibliography(source).flatMap((record) => record.citation ? [record.citation] : []);
}

function extrasById(source: string): Map<string, BibRecord> {
  const extras = new Map<string, BibRecord>();
  for (const record of scanBibliography(source)) if (!record.citation && !extras.has(record.id)) extras.set(record.id, record);
  return extras;
}

const citationMarker = /\[@([A-Za-z0-9_.:-]+)\]/g;

type CitationElement = {
  id?: string;
  hidden?: boolean;
  type: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  parentId?: string;
  markdown?: string;
  cells?: readonly (readonly string[])[];
  placeholder?: { prompt?: string };
  componentId?: string;
};

type CitationSlide = {
  hidden?: boolean;
  layout?: string;
  slots?: Readonly<Record<string, { markdown?: string }>>;
  elements: readonly CitationElement[];
};

type CitationDeck = {
  slides: readonly CitationSlide[];
  layouts?: Readonly<Record<string, { elements: readonly CitationElement[] }>>;
  components?: Readonly<Record<string, { width?: number; height?: number; elements: readonly CitationElement[] }>>;
};

function citationChunks(element: CitationElement): string[] {
  if (element.type === "text" && element.markdown) return [element.markdown];
  if (element.type === "table") return (element.cells ?? []).flatMap((row) => [...row]);
  return [];
}

function authoredText(element: CitationElement, slots: CitationSlide["slots"]): CitationElement {
  if (element.type !== "text" || !element.placeholder) return element;
  const authored = slots?.[element.id ?? ""]?.markdown !== undefined ? slots[element.id ?? ""]?.markdown ?? "" : element.markdown ?? "";
  return { ...element, markdown: authored.trim() ? authored : "" };
}

function hiddenByAncestor(elements: readonly CitationElement[], element: CitationElement, seen = new Set<string>()): boolean {
  if (element.hidden) return true;
  if (!element.id || !element.parentId || seen.has(element.id)) return false;
  seen.add(element.id);
  const parent = elements.find((item) => item.id === element.parentId);
  return parent ? hiddenByAncestor(elements, parent, seen) : false;
}

type CitationPiece = { x: number; y: number; index: number; chunks: string[] };

function collectPieces(
  elements: readonly CitationElement[],
  origin: { x: number; y: number },
  scale: { x: number; y: number },
  slots: CitationSlide["slots"],
  components: CitationDeck["components"],
  pieces: CitationPiece[],
  cursor: { index: number },
  seenComponents = new Set<string>()
): void {
  for (const source of elements) {
    const index = cursor.index;
    cursor.index += 1;
    if (hiddenByAncestor(elements, source)) continue;
    const element = authoredText(source, slots);
    const x = origin.x + element.x * scale.x;
    const y = origin.y + element.y * scale.y;
    const chunks = citationChunks(element);
    if (chunks.length) pieces.push({ x, y, index, chunks });
    if (element.type !== "component" || !element.componentId || !element.id || seenComponents.has(element.id)) continue;
    const component = components?.[element.componentId];
    if (!component) continue;
    seenComponents.add(element.id);
    const width = element.width ?? component.width ?? 1;
    const height = element.height ?? component.height ?? 1;
    const nextScale = {
      x: scale.x * (component.width ? width / component.width : 1),
      y: scale.y * (component.height ? height / component.height : 1)
    };
    collectPieces(component.elements, { x, y }, nextScale, undefined, components, pieces, cursor, seenComponents);
  }
}

function isCitationDeck(source: readonly CitationSlide[] | CitationDeck): source is CitationDeck {
  return !Array.isArray(source);
}

/** Citations in first-appearance order, top to bottom across visible slides. A deck also includes painted layout, slot, and instantiated component text. */
export function citedEntries(source: readonly CitationSlide[] | CitationDeck, entries: readonly Citation[]): Citation[] {
  return isCitationDeck(source) ? citedFromSlides(source.slides, source, entries) : citedFromSlides(source, undefined, entries);
}

function citedFromSlides(slides: readonly CitationSlide[], deck: CitationDeck | undefined, entries: readonly Citation[]): Citation[] {
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  const seen = new Set<string>();
  const ordered: Citation[] = [];
  for (const slide of slides) {
    if (slide.hidden) continue;
    const pieces: CitationPiece[] = [];
    const cursor = { index: 0 };
    if (deck && slide.layout) {
      const layout = deck.layouts?.[slide.layout];
      if (layout) collectPieces(layout.elements, { x: 0, y: 0 }, { x: 1, y: 1 }, slide.slots, deck.components, pieces, cursor);
    }
    collectPieces(slide.elements, { x: 0, y: 0 }, { x: 1, y: 1 }, undefined, deck?.components, pieces, cursor);
    pieces.sort((left, right) => left.y - right.y || left.x - right.x || left.index - right.index);
    for (const piece of pieces) {
      for (const chunk of piece.chunks) {
        for (const match of chunk.matchAll(citationMarker)) {
          const key = match[1] ?? "";
          if (!key || seen.has(key)) continue;
          const entry = byKey.get(key);
          if (!entry) continue;
          seen.add(key);
          ordered.push(entry);
        }
      }
    }
  }
  return ordered;
}

export function bibliographyBody(entries: readonly Citation[], template: string, indent: number, hasReference: boolean): string {
  if (entries.length) return formatBibliography(entries, template, indent);
  return hasReference ? "No citations are used in the slides." : "Choose a reference file in the Bibliography tab.";
}

export function formatBibliography(entries: readonly Citation[], template: string, indent: number): string {
  return entries.map((entry, index) => formatCitation(entry, template, indent, { number: index + 1 })).join("\n");
}

export function formatCitation(entry: Citation, template: string, indent: number, options?: { number?: number; markup?: boolean }): string {
  const spaces = " ".repeat(clampIndent(indent));
  const values: Record<string, string> = {
    author: formatAuthor(citationField(entry, "author"), "bibliography"),
    shortauthor: formatAuthor(citationField(entry, "author"), "inline"),
    number: options?.number ? String(options.number) : "",
    year: yearOf(entry),
    date: citationField(entry, "date") || yearOf(entry),
    title: citationField(entry, "title"),
    url: citationField(entry, "url"),
    doi: citationField(entry, "doi"),
    journal: citationField(entry, "journal"),
    booktitle: citationField(entry, "booktitle"),
    publisher: citationField(entry, "publisher"),
    eprint: citationField(entry, "eprint"),
    key: entry.key,
    type: entry.type
  };
  const indentMark = "\u0000";
  let text = (template.trim() ? template : CHICAGO_CITATION_FORMAT).replaceAll("#indent", indentMark);
  text = text.replace(/@([A-Za-z]+)/g, (_match, name: string) => values[name.toLowerCase()] || "\u0001");
  text = text.replace(/[ \t]{2,}/g, " ");
  text = text.replaceAll(indentMark, spaces);
  text = text.replace(/[ \t]+\./g, ".");
  text = text.replace(/(?:\u0001\s*)+\.+/g, ".");
  text = text.replace(/\.+(?:\s*\u0001)+/g, ".");
  text = text.replace(/\u0001/g, "");
  return normalizeCitationMarkup(text.replace(/[ \t]+$/gm, "").trimEnd(), options?.markup === true);
}

export function expandCitationMarkers(source: string, entries: readonly Citation[], template = CHICAGO_INLINE_FORMAT, indent = 0): string {
  return source.replace(/\[@([A-Za-z0-9_.:-]+)\]/g, (match, key: string) => {
    const index = entries.findIndex((item) => item.key === key);
    const entry = entries[index];
    return entry ? formatCitation(entry, template, indent, { number: index + 1, markup: true }) : match;
  });
}

export function inlineCitation(entry: Citation): string {
  return formatCitation(entry, CHICAGO_INLINE_FORMAT, 0, { number: 1 });
}

function normalizeCitationMarkup(source: string, markup: boolean): string {
  let current = source;
  for (;;) {
    const next = current.replace(/#(?:sup|small)\{([^{}]*)\}/g, (_match, inner: string) => {
      if (!inner.trim()) return "";
      return markup ? _match : inner;
    });
    if (next === current) return current;
    current = next;
  }
}

export function citationField(entry: Citation, name: string): string {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(entry.fields)) {
    if (key.toLowerCase() === wanted) return value;
  }
  return "";
}

function yearOf(entry: Citation): string {
  const year = citationField(entry, "year");
  if (year) return year;
  return citationField(entry, "date").match(/\d{4}/)?.[0] ?? "";
}

function formatAuthor(raw: string, style: "bibliography" | "inline"): string {
  const people = raw.split(/\s+and\s+/i).map((person) => person.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!people.length) return "";
  if (style === "inline") {
    const lasts = people.map(lastName);
    if (lasts.length === 1) return lasts[0] ?? "";
    if (lasts.length === 2) return `${lasts[0]} and ${lasts[1]}`;
    return `${lasts.slice(0, -1).join(", ")}, and ${lasts.at(-1)}`;
  }
  if (people.length === 1) return people[0] ?? "";
  if (people.length === 2) return `${people[0]}, and ${people[1]}`;
  return `${people.slice(0, -1).join(", ")}, and ${people.at(-1)}`;
}

function lastName(person: string): string {
  const comma = person.indexOf(",");
  if (comma >= 0) return person.slice(0, comma).trim();
  return person.split(/\s+/).at(-1) ?? person;
}

function parseFields(source: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let index = 0;
  while (index < source.length) {
    while (index < source.length && /[\s,]/.test(source[index] ?? "")) index += 1;
    if (index >= source.length) break;
    const start = index;
    while (index < source.length && /[A-Za-z0-9_-]/.test(source[index] ?? "")) index += 1;
    const name = source.slice(start, index).trim();
    while (index < source.length && /\s/.test(source[index] ?? "")) index += 1;
    if (!name || source[index] !== "=") {
      index += 1;
      continue;
    }
    index += 1;
    while (index < source.length && /\s/.test(source[index] ?? "")) index += 1;
    const value = readValue(source, index);
    if (!value) break;
    fields[name] = cleanField(value.text);
    index = value.end;
  }
  return fields;
}

function readValue(source: string, index: number): { text: string; end: number } | undefined {
  const opener = source[index];
  if (opener === "{") {
    const body = readBrace(source, index);
    return body ? { text: body.text, end: body.end } : undefined;
  }
  if (opener === "\"") {
    let cursor = index + 1;
    let text = "";
    while (cursor < source.length) {
      const character = source[cursor] ?? "";
      if (character === "\\" && cursor + 1 < source.length) {
        text += source[cursor + 1];
        cursor += 2;
        continue;
      }
      if (character === "\"") return { text, end: cursor + 1 };
      text += character;
      cursor += 1;
    }
    return { text, end: source.length };
  }
  let cursor = index;
  while (cursor < source.length && !/[\s,]/.test(source[cursor] ?? "")) cursor += 1;
  return { text: source.slice(index, cursor), end: cursor };
}

function readBrace(source: string, openIndex: number): { text: string; end: number } | undefined {
  let depth = 0;
  let text = "";
  for (let index = openIndex; index < source.length; index += 1) {
    const character = source[index] ?? "";
    if (character === "\\" && index + 1 < source.length) {
      const next = source[index + 1] ?? "";
      if (next === "{" || next === "}") {
        if (depth > 0) text += character + next;
        index += 1;
        continue;
      }
    }
    if (character === "{") {
      if (depth > 0) text += character;
      depth += 1;
      continue;
    }
    if (character === "}") {
      depth -= 1;
      if (depth === 0) return { text, end: index + 1 };
      text += character;
      continue;
    }
    if (depth > 0) text += character;
  }
  return undefined;
}

function cleanField(value: string): string {
  return value.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}

function clampIndent(indent: number): number {
  if (!Number.isFinite(indent)) return 0;
  return Math.max(0, Math.min(32, Math.trunc(indent)));
}
