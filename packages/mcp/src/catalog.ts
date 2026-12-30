/** Compact authoring catalog. `search` runs guest code against this object. */
export const codemodeCatalog = {
  coordinates: {
    origin: "top-left",
    x: "right",
    y: "down",
    defaultSize: { width: 1920, height: 1080 },
    orientation: "landscape keeps deck.size. portrait swaps that slide's width and height. Objects keep their coordinates.",
    margin: 96,
    newElement: "MCP places a new element at x 96, y 140, then steps 32 right and 28 down so later elements do not stack. The editor starts at 240, 240. The default box is 800 by 140. A Manim element is 1280 by 720."
  },
  citations: {
    marker: "[@key]",
    number: "first appearance from the top of each visible slide downward",
    bibliographySlide: "set slide.bibliography true; the list contains only referenced keys",
    tokens: ["@author", "@shortauthor", "@year", "@title", "@url", "@number", "#sup{...}", "#small{...}"],
    indent: "#indent works only in the bibliography template (bibliography.format). It is not a slide-markdown token."
  },
  morph: "Morph runs only when the slide you arrive on has transition type morph. It matches a unique element name against the previous visible slide. Hidden slides are skipped. A blank name does not morph. The same name twice on one slide does not morph.",
  creating: {
    file: "create true starts from createDeck when the path is missing. The file is written only if the script changes that deck. A script that only reads leaves the path absent and returns changed false.",
    titleSlide: "The new deck has one slide titled \"Title slide\" and a centered heading of the deck title. A deck must keep at least one slide, so remove that slide only after adding another, or replace its contents."
  },
  operations: [
    { name: "deck", signature: "slidepix.deck()", returns: "title, author, size, theme, slideCount, header, footer" },
    { name: "slides", signature: "slidepix.slides()", returns: "id, 1-based index, title, hidden, bibliography, orientation, elementCount" },
    { name: "slide", signature: "slidepix.slide(ref)", returns: "slide fields and elements. Text markdown is complete. preview is included when markdown is longer than 800 characters." },
    { name: "addSlide", signature: "slidepix.addSlide({ title, notes, bibliography, orientation, transition, background, backgroundImage, after, index })", returns: "id and 1-based index", note: "index is a 0-based insertion position. 0 inserts the slide first. Other slide refs are 1-based. Omit index to append, or pass after a slide ref. Do not pass index and after together. backgroundImage.src other than \"placeholder\" requires storage. No bytes are copied." },
    { name: "updateSlide", signature: "slidepix.updateSlide(ref, patch)", patch: ["title", "notes", "hidden", "bibliography", "hidePageNumber", "orientation", "background", "backgroundImage", "transition", "layout", "advance", "advanceDelayMs"] },
    { name: "removeSlide", signature: "slidepix.removeSlide(ref)", note: "the last slide cannot be removed" },
    { name: "addElement", signature: "slidepix.addElement(ref, input)", note: "input.type is required. Text uses theme.fontFamily, theme.foreground, fontSize 48, and lineHeight 1.2. Shapes use theme.accent. Vector strokes use theme.foreground. Tables use theme.fontFamily, theme.foreground, and fontSize 30. Image, video, and audio storage defaults to embedded. posterStorage defaults to embedded. Each element gets a non-empty name (type- plus the first four id characters) unless name is set, and a z above the other elements on that slide." },
    { name: "updateElement", signature: "slidepix.updateElement(ref, elementId, patch)", note: "Applies safe schema fields, including morphKey, transparent, aspectRatio, bend, outputMedia, and posterStorage. Nested style, crop, border, shadow, and playback objects merge. Unknown fields throw and the element is left unchanged. Unknown style fields are stripped, not rejected. Video rejects crop, edgeFade, and border. Changing a Manim orientation refits the box with the editor aspect ratio when lockAspectRatio is true." },
    { name: "removeElement", signature: "slidepix.removeElement(ref, elementId)" },
    { name: "duplicateFollowing", signature: "slidepix.duplicateFollowing(ref, elementId, every?, limit?)", note: "omit every, or pass null, to copy onto each later slide; otherwise copy every nth slide counted from the current one. limit 1 copies onto the next matching slide only. A group copies its descendants. Names are kept and element ids are new." },
    { name: "setMetadata", signature: "slidepix.setMetadata({ title, author, description })" },
    { name: "setTheme", signature: "slidepix.setTheme({ background, foreground, accent, fontFamily })" },
    { name: "setHeader", signature: "slidepix.setHeader({ enabled, text, color, fontSize, align, x, y, width, height })" },
    { name: "setFooter", signature: "slidepix.setFooter({ enabled, text, color, fontSize, align, x, y, width, height })" },
    { name: "setPageNumbers", signature: "slidepix.setPageNumbers({ enabled, format, color, fontSize, align, x, y, width, height, progress })" },
    { name: "setBibliography", signature: "slidepix.setBibliography({ file, storage, source, title, format, citationFormat, indent, titleBox, listBox })" },
    { name: "addAnimation", signature: "slidepix.addAnimation(ref, { targetElementId, phase, effect, trigger, direction, morphTo, countMode, countBy, countTo, countStage, countCurve, countMotion, delayMs, durationMs, groupId })", note: "effect morph needs morphTo, a 0-based morph state index. effect pop grows then settles. effect count targets a counter: countMode is step, stages, state, or to. step adds countBy or the counter step on each click until to. groupId puts the step in that group." },
    { name: "updateAnimation", signature: "slidepix.updateAnimation(ref, animationId, patch)" },
    { name: "removeAnimation", signature: "slidepix.removeAnimation(ref, animationId)" },
    { name: "addAnimationGroup", signature: "slidepix.addAnimationGroup(ref, { mode, start })", note: "mode is together or chain. start is click, together, or chain." },
    { name: "updateAnimationGroup", signature: "slidepix.updateAnimationGroup(ref, groupId, { mode, start })" },
    { name: "removeAnimationGroup", signature: "slidepix.removeAnimationGroup(ref, groupId)", note: "Ungroups the members and leaves the steps in place." },
    { name: "addMorphState", signature: "slidepix.addMorphState(ref)", returns: "0-based index of the new state" },
    { name: "removeMorphState", signature: "slidepix.removeMorphState(ref, index)", note: "index is 0-based. The last remaining state stays." },
    { name: "setMorphPose", signature: "slidepix.setMorphPose(ref, index, elementId, { x, y, width, height, rotation, opacity, value, audioPlay })", note: "value is stored for a counter pose. audioPlay is stored for an audio pose." },
    { name: "defineLayout", signature: "slidepix.defineLayout({ id?, name, background, backgroundImage, elements })", note: "elements use the same input as addElement. Text and image elements can set placeholder: { role, prompt }. A chart may set that placeholder, but setSlot cannot fill it. background null clears the background. backgroundImage is stored, and null clears it. Passing the same element ids again keeps those ids. backgroundImage.src other than \"placeholder\" requires storage." },
    { name: "defineComponent", signature: "slidepix.defineComponent({ id?, name, width, height, elements })", note: "element coordinates are local to the component box. A component cannot contain another component." },
    { name: "applyLayout", signature: "slidepix.applyLayout(ref, layoutId | null)" },
    { name: "setSlot", signature: "slidepix.setSlot(ref, placeholderId, { markdown?, src?, storage? } | null)", note: "Fills a text placeholder with markdown, or an image placeholder with src. storage is required when src is not \"placeholder\". null clears the slot so the layout image returns. Chart placeholders throw." }
  ],
  defaults: {
    textFontSize: 48,
    textLineHeight: 1.2,
    textColor: "theme.foreground",
    textFontFamily: "theme.fontFamily",
    shapeFill: "theme.accent",
    vectorStroke: "theme.foreground",
    tableFontSize: 30,
    tableTextColor: "theme.foreground",
    imageStorage: "embedded",
    posterStorage: "embedded",
    textColorFollowsTheme: true,
    headingEm: { h1: 1.3, h2: 1.15, h3: 1 },
    hidePageNumberAlsoHidesProgress: true,
    entranceHiddenOnlyWhilePresenting: true,
    unknownStyleKeysStripped: true
  },
  examples: {
    darkTheme: { background: "#0b1020", foreground: "#f8fafc", accent: "#f97316", note: "New text, table text, and vector strokes use foreground. Shapes use accent. Table fills stay the light schema colors until set." },
    title: { markdown: "Claim", fontSize: 72, note: "A leading # is drawn at 1.3em, so # plus fontSize 72 is about 94px" },
    bibliography: {
      source: "@misc{slidepix, title = {SlidePix}, author = {SlidePix}, year = {2026}}",
      citationFormat: "#sup{@number}",
      marker: "[@slidepix]",
      slide: { bibliography: true }
    },
    morph: { name: "card", transition: "morph" },
    animation: { phase: "entrance", effect: "fade", trigger: "onClick" },
    slideChain: { advance: "afterPrevious", advanceDelayMs: 400 },
    morphState: { effect: "morph", morphTo: 1 }
  },
  elements: {
    text: {
      fields: ["markdown", "x", "y", "width", "height", "name", "z", "style.fontFamily", "style.fontSize", "style.fontWeight", "style.color", "style.textAlign", "style.verticalAlign", "style.lineHeight"],
      markdown: "headings, lists, **bold**, *italic*, $LaTeX$, [@key]",
      color: "style.color and style.fontFamily follow the deck theme. fontSize defaults to 48 and lineHeight to 1.2. Pass style to override."
    },
    shape: { fields: ["shape", "fill", "stroke", "strokeWidth", "borderRadius", "shadow"], shape: ["rectangle", "ellipse", "triangle"], fill: "theme.accent unless fill is passed" },
    image: { fields: ["src", "storage", "crop", "lockAspectRatio", "aspectRatio", "borderRadius", "edgeFade"], storage: ["linked", "embedded"], note: "storage defaults to embedded. Pass storage to override. src \"placeholder\" is the layout sentinel. An embedded src must stay inside the deck asset directory. Saving does not check that the file exists and does not copy bytes." },
    video: { fields: ["src", "storage", "poster", "posterStorage", "playback.mode", "playback.muted", "playback.loop", "lockAspectRatio", "aspectRatio"], playback: ["autoplay", "manual"], note: "Same src and storage rules as image. posterStorage defaults to embedded. crop, edgeFade, and border are rejected. An embedded poster must stay inside the deck asset directory. Linked paths stay relative." },
    audio: { fields: ["src", "storage", "playback.mode", "playback.muted", "playback.loop", "playback.controls", "playback.display"], playback: ["autoplay", "manual"], display: ["controls", "icon", "hidden"], note: "Same src and storage rules as image. The default box is 800 by 80. display icon shows a speaker mark; hidden keeps playback with no chrome. A morph pose may set audioPlay to start or pause the clip on that state. Linked paths stay relative. MCP does not copy the file." },
    html: { fields: ["html"], note: "Inline HTML for an interactive slide. Present uses a sandboxed iframe without allow-same-origin. The editor shows a non-interactive preview. Script cannot reach the editor or the network. The default box is 960 by 540." },
    table: { fields: ["rows", "columns", "cells", "headerRow", "style"], note: "cells are markdown strings. style.fontFamily and style.color follow the theme. fontSize defaults to 30. headerFill, cellFill, and borderColor stay the schema colors until set." },
    manim: { fields: ["script", "scene", "output", "orientation", "quality", "transparent", "aspectRatio", "outputMedia"], optional: ["script", "scene"], output: ["image", "video"], note: "Without a render, the editor shows a placeholder labeled with the script string. Leave script empty or use a short path; do not paste a long script into the label. Changing orientation refits a locked box to 16:9 or 9:16." },
    vector: { fields: ["kind", "d", "svg", "fill", "stroke", "strokeWidth", "markerStart", "markerEnd", "routing", "bend", "from", "to"], kind: ["path", "connector", "svg"], routing: ["straight", "elbow", "curve"], note: "stroke follows theme.foreground unless set. path d uses a 0–100 box. connector from/to may set elementId and anchor (center, top, right, bottom, left). svg must be one safe <svg> document." },
    group: { fields: ["parentId"], note: "Members point at the group with parentId. Groups can contain groups. duplicateFollowing copies the descendants." },
    component: { fields: ["componentId"], note: "An instance of a component created with defineComponent." },
    chart: { fields: ["chart", "categories", "series", "legend", "valueLabels", "dataLink", "sheet"], chart: ["bar", "line", "area", "pie"], note: "sheet is { headers, roles, rows } with roles category, series, or ignore. dataLink: { elementId, roles? } reads a table on the same slide. Without either, series is [{ name, values }]. A table link is used first. Otherwise a sheet wins over categories. setSlot cannot fill a chart placeholder." },
    mermaid: { fields: ["source", "background", "foreground", "accent"], note: "source is Mermaid text, including mindmap with indented lines. The shared renderer draws it as SVG. background, foreground, and accent override the deck theme. Invalid source shows the parse error in the element box." },
    counter: { fields: ["value", "from", "to", "step", "stages", "decimals", "prefix", "suffix", "padWidth", "padAlign", "padZero", "curve", "motion", "bindMorph", "style"], curve: ["linear", "ease-in", "ease-out"], motion: ["none", "pulse", "slide"], padAlign: ["left", "center", "right"], note: "Presentation starts at from. Without a count animation, each click adds step until to. When stages is set, presentation starts at value if that value is a stage before the last one, otherwise at the first stage. A count animation can override that with Count mode. padWidth is the digit character count; 0 uses the width of from/to. padAlign is left, center, or right. padZero fills a right-aligned width with zeros. bindMorph reads pose.value from the chosen morph state. ease-in starts slow, ease-out starts fast." }
  },
  transitions: ["none", "fade", "slide-left", "slide-right", "slide-up", "slide-down", "morph"],
  effects: ["appear", "pop", "fade", "fly", "morph", "count"],
  triggers: ["onClick", "withPrevious", "afterPrevious"]
} as const;
