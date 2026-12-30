import { describe, expect, it } from "vitest";
import { parsePresentationMarkdown, renderDeckDocument, renderMarkdown, renderPresentationMathMl, roundedEdgeFadeMask } from "./render.js";
import { createDeck, duplicateSlide, elementSchema, parseDeckText } from "./schema.js";

describe("shared document rendering", () => {
  it("renders manim placeholders and rendered output", () => {
    const deck = createDeck("Manim");
    const slide = deck.slides[0]!;
    slide.elements.push(elementSchema.parse({
      id: "manim-1",
      morphKey: "manim-morph",
      type: "manim",
      x: 100,
      y: 100,
      width: 640,
      height: 360,
      rotation: 0,
      opacity: 1,
      z: 1,
      locked: false,
      hidden: false,
      script: "scenes/intro.manim.py",
      scene: "Intro",
      output: "image"
    }));
    expect(renderDeckDocument(deck)).toContain("slidepix-manim-placeholder");
    expect(renderDeckDocument(deck)).toContain("intro.manim.py");

    slide.elements.push(elementSchema.parse({
      id: "manim-2",
      morphKey: "manim-morph-2",
      type: "manim",
      x: 100,
      y: 500,
      width: 640,
      height: 360,
      rotation: 0,
      opacity: 1,
      z: 2,
      locked: false,
      hidden: false,
      script: "clip.manim.py",
      scene: "MotionClip",
      output: "video"
    }));
    expect(renderDeckDocument(deck)).toContain("clip.manim.py");

    const rendered = slide.elements.find((item) => item.id === "manim-1");
    if (rendered?.type === "manim") rendered.outputMedia = { src: "render.png", storage: "embedded" };
    const html = renderDeckDocument(deck);
    expect(html).toContain('src="render.png"');
    expect(html).toContain("slidepix-manim-still");
    expect(html).toContain("object-fit:contain");
  });

  it("renders a selected presenter frame with a viewport fitting runtime", () => {
    const deck = createDeck("Frame test");
    const second = duplicateSlide(deck.slides[0]!);
    deck.slides.push(second);

    const html = renderDeckDocument(deck, undefined, {
      mode: "frame",
      selectedSlideIds: [second.id]
    });

    expect(html).toContain('body class="mode-frame"');
    expect(html).toContain(`data-slide-id="${second.id}"`);
    expect(html).not.toContain(`data-slide-id="${deck.slides[0]!.id}"`);
    expect(html).toContain("const k=Math.min(innerWidth/");
    expect(html).not.toContain("scale(min(calc(");
  });

  it("plays a with-previous step from the previous start and chains after the latest end", () => {
    const html = renderDeckDocument(createDeck("Chain"), undefined, { mode: "present" });
    expect(html).toContain("const slides=[...document.querySelectorAll('.slidepix-slide')],transitions=");
    expect(html).toContain(",offsets=");
    expect(html).toContain("play(current,offs[step]||0)");
    expect(html).toContain("frames=a.effect==='pop'?(a.phase==='exit'?popOut:popIn):a.phase==='exit'?[shown,hidden]");
    expect(html).toContain("function clearTimers()");
    expect(html).not.toContain("</script><script>");
  });

  it("applies an explicit animation state when navigation stays on the active slide", () => {
    const html = renderDeckDocument(createDeck("Boundary test"), undefined, { mode: "present" });

    expect(html).toContain("if(bounded===index&&active)");
    expect(html).toContain("animationState==='final'?finish():reset()");
    expect(html).toContain("if(!initial.has(a.targetElementId))");
  });

  it("pauses media on the slide being left and when the audience is hidden", () => {
    const html = renderDeckDocument(createDeck("Video lifecycle"), undefined, { mode: "present" });

    expect(html).toContain("function pauseVideos(slide)");
    expect(html).toContain("querySelectorAll('video,audio')");
    expect(html).toContain("pauseVideos(previous)");
    expect(html).toContain("addEventListener('visibilitychange'");
  });

  it("renders an audio element with playback attributes", () => {
    const deck = createDeck("Audio");
    deck.slides[0]!.elements.push(elementSchema.parse({
      id: "audio-1",
      morphKey: "audio-morph",
      type: "audio",
      src: "clip.mp3",
      storage: "embedded",
      x: 96,
      y: 140,
      width: 640,
      height: 80,
      z: 1,
      playback: { mode: "autoplay", muted: true, loop: true, controls: true }
    }));
    const html = renderDeckDocument(deck, undefined, { mode: "present" });
    expect(html).toContain("slidepix-audio");
    expect(html).toContain('<audio src="clip.mp3" preload="metadata" autoplay muted loop controls>');
    expect(html).toContain("data-audio-display=\"controls\"");
    expect(html).toContain("function bindAudioControls");
    expect(html).toContain("pending*total");
  });

  it("renders a sandboxed html embed and holds slide advance while the pointer is inside", () => {
    const deck = createDeck("HTML");
    deck.slides[0]!.elements.push(elementSchema.parse({
      id: "html-1",
      morphKey: "html-morph",
      type: "html",
      html: "<button>Go</button>",
      x: 96,
      y: 140,
      width: 960,
      height: 540,
      z: 1
    }));
    const html = renderDeckDocument(deck, undefined, { mode: "present" });
    expect(html).toContain("slidepix-html");
    expect(html).toContain('sandbox="allow-scripts allow-forms"');
    expect(html).not.toContain("allow-same-origin");
    expect(html).toContain("srcdoc=");
    expect(html).toContain("window.slidepixHtmlHold");
    expect(html).toContain("&lt;button&gt;Go&lt;/button&gt;");
  });

  it("chains a slide after the previous one when advance is afterPrevious", () => {
    const deck = createDeck("Chain");
    deck.slides.push({ ...structuredClone(deck.slides[0]!), id: "slide-2", title: "Next", advance: "afterPrevious", advanceDelayMs: 250 });
    const html = renderDeckDocument(deck, undefined, { mode: "present" });
    expect(html).toContain("advances=");
    expect(html).toContain("afterPrevious");
    expect(html).toContain("function maybeChain()");
  });

  it("plays an in-slide morph animation from the stored morph states", () => {
    const deck = createDeck("Morph");
    const slide = deck.slides[0]!;
    slide.morphStates = [
      { id: "state-1", poses: { [slide.elements[0]!.id]: { x: 180, y: 360, width: 1560, height: 300, rotation: 0, opacity: 1 } } },
      { id: "state-2", poses: { [slide.elements[0]!.id]: { x: 260, y: 360, width: 1560, height: 300, rotation: 0, opacity: 1 } } }
    ];
    slide.timeline.push({ id: "morph-1", targetElementId: slide.elements[0]!.id, phase: "entrance", effect: "morph", trigger: "onClick", morphTo: 1, delayMs: 0, durationMs: 400, easing: "ease-in-out" });
    const html = renderDeckDocument(deck, undefined, { mode: "present" });
    expect(html).toContain("morphStates=");
    expect(html).toContain("a.effect==='morph'");
    expect(html).toContain("applyPoses(s,morphStates[index]?.[a.morphTo||0]?.poses)");
  });

  it("renders a counter and plays count animations", () => {
    const deck = createDeck("Count");
    deck.slides[0]!.elements.push(elementSchema.parse({
      id: "counter-1",
      morphKey: "counter-1",
      type: "counter",
      x: 100,
      y: 100,
      width: 400,
      height: 140,
      value: 42,
      style: {}
    }));
    const html = renderDeckDocument(deck, undefined, { mode: "present" });
    expect(html).toContain("slidepix-counter");
    expect(html).toContain("a.effect==='count'");
    expect(html).toContain("function playCount");
    expect(html).toContain("function counterStart");
    expect(html).toContain("data-authored-value=\"42\"");
    expect(html).toContain("dataset.authoredValue");
    expect(html).toContain(".slidepix-counter[data-counter-id]");
    expect(html).toContain("a.morphTo??1");
    expect(html).toContain("a.phase==='entrance'&&e");
    expect(html).toContain("a.effect!=='count'");
    expect(html).toContain("countUnfinished");
    expect(html).toContain("motion==='slide'?'slide'");
    expect(html).toContain("function paintGlyph");
    expect(html).toContain("if(node.dataset.layout&&prev===next)return;");
    expect(html).toContain("data-pad-align=");
    expect(html).toContain("slidepix-counter-affix");
    expect(html).toContain("position:absolute;left:0;right:0;top:0");
    expect(html).toContain("holds.filter(countUnfinished)");
    expect(html).toContain("function playImplicit");
    expect(html).toContain("implicitOpen()");
    expect(html).toContain("stages.indexOf(authored)>=0");
    expect(html).toContain("slidepix-counter-digit");
    expect(html).toContain(">4</span>");
    expect(html).toContain(">2</span>");
  });

  it("renders a lone YouTube iframe as a cross-origin player", () => {
    const deck = createDeck("YouTube");
    deck.slides[0]!.elements.push(elementSchema.parse({
      id: "html-yt",
      morphKey: "html-yt",
      type: "html",
      html: `<iframe width="560" height="315" src="https://www.youtube.com/embed/c-xaaEiyxA4?si=Y8FVUZEPqfOYPx-9" title="YouTube video player" frameborder="0" allowfullscreen></iframe>`,
      x: 96,
      y: 140,
      width: 960,
      height: 540,
      z: 1
    }));
    const html = renderDeckDocument(deck, undefined, { mode: "present" });
    expect(html).toContain('src="https://www.youtube.com/embed/c-xaaEiyxA4"');
    expect(html).toContain('sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"');
    expect(html).not.toContain("srcdoc=");
  });

  it("plays appear-with-animation as a grow-then-settle pop", () => {
    const html = renderDeckDocument(createDeck("Pop"), undefined, { mode: "present" });
    expect(html).toContain("a.effect==='pop'");
    expect(html).toContain("scale(1.16)");
    expect(html).toContain("scale(0.62)");
  });

  it("initializes the destination timeline before starting its morph animations", () => {
    const html = renderDeckDocument(createDeck("Morph ordering"), undefined, { mode: "present" });
    const stateIndex = html.indexOf("animationState==='final'?finish():reset()");
    const morphIndex = html.indexOf("if(t.type==='morph')", stateIndex);

    expect(stateIndex).toBeGreaterThan(-1);
    expect(morphIndex).toBeGreaterThan(stateIndex);
    expect(html).toContain("if(e.style.visibility==='hidden')continue");
    expect(html).not.toContain("e.style.visibility='visible';const prior");
  });

  it("letterboxes present mode on black and pushes both slides across that stage", () => {
    const deck = createDeck("Slide transition");
    const second = duplicateSlide(deck.slides[0]!);
    second.transition = { type: "slide-left", durationMs: 700, easing: "ease-in-out" };
    deck.slides.push(second);

    const html = renderDeckDocument(deck, undefined, { mode: "present" });

    expect(html).toContain("html,body{margin:0;background:#ffffff");
    expect(html).toContain("html.mode-present,html.mode-frame,body.mode-present,body.mode-frame{background:#000}");
    expect(html).toContain(".mode-present .slidepix-stage,.mode-frame .slidepix-stage{position:absolute;overflow:hidden");
    expect(html).toContain("s.style.left='0px'");
    expect(html).not.toContain("background:#020617");
    expect(html).toContain(".slidepix-slide.active,.mode-present .slidepix-slide.transitioning{display:block}");
    expect(html).toContain("function slideTransition(current,previous,transition)");
    expect(html).toContain("previous.animate([{transform:priorBase}");
    expect(html).toContain("function slideShift(type,node)");
    expect(html).toContain("slideShift(transition.type,current)");
    expect(html).toContain("function reverseSlide(type){return type==='slide-left'?'slide-right':type==='slide-right'?'slide-left':type==='slide-up'?'slide-down':type==='slide-down'?'slide-up':type}");
    expect(html).toContain("previous&&bounded<fromIndex&&traversed&&String(traversed.type||'').startsWith('slide-')");
    expect(html).toContain("fit();if(t.type==='morph')");
    expect(html).toContain("function toOklch");
    expect(html).toContain("if(prior.paint)animatePaint");
    expect(html).toContain("borderColor:prior.border");
  });

  it("keeps negative layers above the slide background in every output", () => {
    const html = renderDeckDocument(createDeck("Layers"));

    expect(html).toContain(".slidepix-slide{position:relative;overflow:hidden;isolation:isolate;page-break-inside:avoid;break-inside:avoid}");
    expect(html).not.toContain("page-break-after:always");
  });

  it("paints header, pagination, and a progress bar from slide chrome", () => {
    const deck = createDeck("Numbers");
    deck.header = { ...deck.header, enabled: true, text: "Talk header" };
    deck.pageNumbers.format = "{n}/{total}";
    deck.pageNumbers.progress.enabled = true;
    const html = renderDeckDocument(deck);
    expect(html).toContain("Talk header");
    expect(html).toContain("1/1");
    expect(html).toContain("slidepix-progress-fill");
    deck.pageNumbers.enabled = false;
    deck.slides[0]!.hidePageNumber = true;
    expect(renderDeckDocument(deck)).not.toContain('class="slidepix-page-number"');
  });

  it("renders a bibliography slide and inline citations from the reference file", () => {
    const deck = createDeck("Sources");
    deck.slides[0]!.bibliography = true;
    const title = deck.slides[0]!.elements[0];
    if (!title || title.type !== "text") throw new Error("expected a title text element");
    title.markdown = "See [@smith2024quantum].";
    const html = renderDeckDocument(deck, undefined, { bibliographySource: `@misc{smith2024quantum, title={Quantum}, author={Smith, John}, year={2024}, url={https://example.test} }` });
    expect(html).toContain("(Smith 2024)");
    deck.bibliography.citationFormat = "#sup{@number}";
    expect(renderDeckDocument(deck, undefined, { bibliographySource: `@misc{smith2024quantum, title={Quantum}, author={Smith, John}, year={2024}, url={https://example.test} }` })).toContain('<sup class="slidepix-citation-sup">1</sup>');
    expect(html).toContain("slidepix-bibliography");
    expect(html).toContain("Quantum");
  });

  it("keeps tab stops in text instead of turning a leading tab into a code block", () => {
    expect(renderMarkdown("Name\tAda")).toContain("Name\tAda");
    expect(renderMarkdown("Name\tAda")).not.toContain("\uE000");
    expect(parsePresentationMarkdown("\tAda")[0]).toMatchObject({ type: "paragraph", runs: [expect.objectContaining({ text: "\tAda" })] });
    expect(renderDeckDocument(createDeck("Tabs"))).toContain("tab-size:4");
    expect(renderDeckDocument(createDeck("Tabs"))).toContain("margin-top:.3em;margin-bottom:.3em");
  });

  it("renders camera-pose LaTeX atomically and ends a compact list before following prose", () => {
    const source = [
      "For each frame $i$, we therefore need:",
      "- the RGB image $I_i$",
      "- the camera pose ${}^{W}\\mathbf{T}_{C_i} \\in SE(3)$",
      "where ${}^{W}\\mathbf{T}_{C_i}$ represents the pose of camera $C_i$ in the world frame $W$.",
    ].join("\n");
    const html = renderMarkdown(source);

    expect(html).toContain("<msup>");
    expect(html).toContain("<msub>");
    expect(html).toContain("vlist-t");
    expect(html).toContain("</ul>\n<p>where");
    expect(renderMarkdown("first\nsecond")).toContain("first<br>second");
    expect(renderMarkdown("first\nsecond")).not.toContain("<br>\n");
    expect(renderDeckDocument(createDeck("Math"))).toContain(".katex{display:inline-block;font-size:1em;white-space:nowrap}");
    expect(renderDeckDocument(createDeck("Math"))).toContain(".katex-html{display:none!important}");
  });

  it("adds deterministic syntax highlighting to fenced code", () => {
    const html = renderMarkdown("```python\ndef train(value):\n    return value + 1\n```");

    expect(html).toContain('data-language="python"');
    expect(html).toContain("hljs-keyword");
    expect(html).toContain("hljs-title");
    expect(renderMarkdown("```js\nconst value = 1;\n```")).toContain('data-language="js"');
    expect(renderMarkdown("```js\nconst value = 1;\n```")).toContain("hljs-keyword");
    expect(renderMarkdown("```not-a-language\nplain text\n```")).toContain('data-language="not-a-language"');
    expect(renderMarkdown("```\nplain text\n```")).toContain('data-language="text"');
    expect(renderMarkdown("[ok](https://example.com) [bad](javascript:alert(1))")).toContain('href="https://example.com"');
    expect(renderMarkdown("[ok](https://example.com) [bad](javascript:alert(1))")).not.toContain('href="javascript:');
  });

  it("exposes the shared Markdown structure for semantic exporters", () => {
    const blocks = parsePresentationMarkdown("# Title **bold** $x^2$\n\n- item\n\n```ts\nconst value = 2;\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |");

    expect(blocks[0]).toMatchObject({ type: "heading", level: 1 });
    expect(blocks[0]?.type === "heading" && blocks[0].runs).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "text", text: "bold", bold: true }),
      expect.objectContaining({ kind: "math", latex: "x^2" })
    ]));
    expect(blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "list-item", level: 0 }),
      expect.objectContaining({ type: "code", language: "ts", runs: expect.arrayContaining([expect.objectContaining({ token: "hljs-keyword" })]) }),
      expect.objectContaining({ type: "table", headerRow: true })
    ]));
    expect(renderPresentationMathMl("\\frac{x}{y}", true)).toContain("<mfrac>");
  });

  it("renders four-sided image edge fading and passes media storage to the resolver", () => {
    const deck = createDeck("Media");
    deck.slides[0]!.elements.push({
      id: "image-1", morphKey: "image-morph", type: "image", name: "chart", src: "media/chart.png", storage: "linked",
      x: 0, y: 0, width: 400, height: 300, rotation: 0, opacity: 1, z: 1, locked: false, hidden: false,
      crop: { x: 0, y: 0, width: 1, height: 1 }, borderRadius: 24, edgeFade: 20, border: { width: 0, color: "transparent" }, lockAspectRatio: false
    });
    const calls: string[] = [];
    const html = renderDeckDocument(deck, (reference, storage) => { calls.push(`${storage}:${reference}`); return reference; });

    expect(calls).toContain("linked:media/chart.png");
    expect(html).toContain("data:image/svg+xml");
    expect(html).toContain("feGaussianBlur");
    expect(html).toContain("mask-size:100% 100%");
  });

  it("renders a storage-aware full-slide background image", () => {
    const deck = createDeck("Background");
    deck.slides[0]!.backgroundImage = { src: "media/background image.png", storage: "linked" };
    const calls: string[] = [];
    const html = renderDeckDocument(deck, (reference, storage) => { calls.push(`${storage}:${reference}`); return `resolved/${reference}`; });

    expect(calls).toContain("linked:media/background image.png");
    expect(html).toContain("background-image:url(&#039;resolved/media/background%20image.png&#039;)");
    expect(html).toContain("background-size:100% 100%");
  });

  it("builds a rounded edge-fade mask from element geometry", () => {
    const mask = roundedEdgeFadeMask(600, 400, 80, 50);

    expect(mask).toContain(encodeURIComponent('viewBox="0 0 600 400"'));
    expect(mask).toContain(encodeURIComponent('rx="44"'));
    expect(roundedEdgeFadeMask(600, 400, 80, 0)).toBeUndefined();
  });

  it("stretches a pasted SVG to its element box in presentation HTML", () => {
    const deck = createDeck("Wheel");
    deck.slides[0]!.elements.push(elementSchema.parse({
      id: "wheel", morphKey: "wheel", type: "vector", kind: "svg",
      x: 240, y: 240, width: 1315, height: 779, z: 1,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1em" height="1em" viewBox="0 0 24 24"><path d="M12 2v4"/></svg>`
    }));

    const html = renderDeckDocument(deck, undefined, { mode: "present" });

    expect(html).toContain(".slidepix-vector svg,.slidepix-chart,.slidepix-mermaid,.slidepix-mermaid>svg{width:100%;height:100%;display:block;overflow:visible}");
    expect(html).toContain('class="slidepix-element slidepix-vector"');
    expect(html).toContain('width="100%"');
    expect(html).toContain("position:absolute;inset:0;width:100%;height:100%");
    expect(html).not.toContain('width="1em"');
  });

  it("keeps editor font sizes literal and disables browser text autoscaling", () => {
    const deck = createDeck("Typography parity");
    const text = deck.slides[0]!.elements[0];
    if (text?.type !== "text") throw new Error("Expected title text");
    text.style.fontSize = 73;

    const html = renderDeckDocument(deck, undefined, { mode: "present" });

    expect(html).toContain("font-size:73px");
    expect(html).toContain("&quot;Segoe UI&quot;");
    expect(html).toContain("-webkit-text-size-adjust:none;text-size-adjust:none");
    expect(html).toContain('class="slidepix-text-content"');
  });

  it("renders transparent paints, shape shadows, and Markdown tables", () => {
    const deck = createDeck("Drawing and tables");
    deck.slides[0]!.elements.push(
      elementSchema.parse({
        id: "shape-1", morphKey: "shape-morph", type: "shape", shape: "rectangle",
        x: 20, y: 20, width: 300, height: 200, z: 1,
        fill: "transparent", stroke: "transparent", strokeWidth: 4,
        shadow: { enabled: true, color: "#11223380", offsetX: 7, offsetY: 9, blur: 18 }
      }),
      elementSchema.parse({
        id: "table-1", morphKey: "table-morph", type: "table",
        x: 100, y: 300, width: 800, height: 400, z: 2,
        rows: 2, columns: 2, cells: [["**Name**", "Value"], ["Alpha", "$x^2$"]],
        style: { headerFill: "transparent", cellFill: "transparent", borderColor: "transparent" }
      })
    );

    const html = renderDeckDocument(deck);

    expect(html).toContain("background:transparent;border:4px solid transparent");
    expect(html).toContain("drop-shadow(7px 9px 18px #11223380)");
    expect(html).toContain('class="slidepix-table-content"');
    expect(html.match(/<th /g)).toHaveLength(2);
    expect(html.match(/<td /g)).toHaveLength(2);
    expect(html.match(/<th style="[^"]*text-align:center/g)).toHaveLength(2);
    expect(html).toContain("<strong>Name</strong>");
    expect(html).toContain("<math");
  });

  it("paints a layout placeholder, a component, and a chart linked to a table", () => {
    const deck = createDeck("Composed");
    deck.layouts.opening = {
      name: "Opening",
      elements: [elementSchema.parse({ id: "title", morphKey: "title", type: "text", x: 80, y: 80, width: 800, height: 80, markdown: "Layout title", style: {}, placeholder: { role: "title", prompt: "Title" } })]
    };
    deck.components.card = {
      name: "Card", width: 200, height: 80,
      elements: [elementSchema.parse({ id: "label", morphKey: "label", type: "text", x: 0, y: 0, width: 200, height: 80, markdown: "Reusable", style: {} })]
    };
    const slide = deck.slides[0]!;
    slide.layout = "opening";
    slide.slots.title = { markdown: "Slide title" };
    slide.elements.push(
      elementSchema.parse({ id: "card", morphKey: "card", type: "component", componentId: "card", x: 100, y: 200, width: 400, height: 160, z: 1 }),
      elementSchema.parse({ id: "numbers", morphKey: "numbers", type: "table", x: 0, y: 0, width: 10, height: 10, rows: 2, columns: 2, headerRow: true, cells: [["", "Sales"], ["Q1", "3"]], hidden: true }),
      elementSchema.parse({ id: "sales", morphKey: "sales", type: "chart", chart: "bar", x: 500, y: 200, width: 500, height: 300, dataLink: { elementId: "numbers" } })
    );
    const parsed = parseDeckText(JSON.stringify(deck));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const html = renderDeckDocument(parsed.deck);
    expect(html).toContain("Slide title");
    expect(html).toContain("Reusable");
    expect(html).toContain("Sales");
    expect(html).toContain("<svg");
  });

  it("paints a portrait slide on the swapped page and keeps chrome on the edges", () => {
    const deck = createDeck("Portrait");
    deck.slides[0]!.orientation = "portrait";
    deck.pageNumbers.progress.enabled = true;
    const html = renderDeckDocument(deck);
    expect(html).toContain('data-orientation="portrait"');
    expect(html).toContain('data-width="1080"');
    expect(html).toContain('data-height="1920"');
    expect(html).toContain("width:1080px;height:1920px");
    expect(html).toContain("left:680px;top:1852px");
    expect(html).toContain("left:64px;top:1904px;width:952px;height:8px");
    expect(html).toContain("@page slidepix-1080x1920{size:1080px 1920px;margin:0}");
    const present = renderDeckDocument(deck, undefined, { mode: "present" });
    expect(present).toContain("s.style.left='0px'");
    expect(present).toContain("function complete()");
    expect(present).toContain("window.slidepixComplete=complete");
    const script = present.match(/<script>([\s\S]*)<\/script>/)?.[1];
    expect(script).toBeTruthy();
    expect(() => new Function(script!)).not.toThrow();
  });

  it("escapes raw HTML and refuses links that are not http, https, mailto, or an anchor", () => {
    const html = renderMarkdown([
      "<script>alert(1)</script>",
      "<img src=x onerror=alert(1)>",
      "[bad](javascript:alert(1))",
      "[file](file:///etc/passwd)",
      "[ok](https://example.com/path)",
      "[mail](mailto:a@b.example)"
    ].join("\n\n"));
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/href\s*=\s*["']?\s*javascript:/i);
    expect(html).not.toMatch(/href\s*=\s*["']?\s*file:/i);
    expect(html).toContain('href="https://example.com/path"');
    expect(html).toContain('href="mailto:a@b.example"');
  });

  it("keeps speaker notes out of the rendered slide", () => {
    const deck = createDeck("Notes");
    deck.slides[0]!.notes = "SPEAKER_ONLY_NOTE";
    expect(renderDeckDocument(deck, undefined, { mode: "present" })).not.toContain("SPEAKER_ONLY_NOTE");
    expect(renderDeckDocument(deck, undefined, { mode: "print" })).not.toContain("SPEAKER_ONLY_NOTE");
  });
});
