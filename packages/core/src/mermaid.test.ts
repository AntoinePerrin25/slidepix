import { describe, expect, it } from "vitest";
import { mermaidMarkup } from "./mermaid.js";
import { createDeck, elementSchema } from "./schema.js";
import { renderDeckDocument } from "./render.js";

describe("mermaid diagrams", () => {
  it("paints a flowchart and keeps nested architecture icons", () => {
    const flow = mermaidMarkup("flowchart TD\n  Start --> Finish", { background: "#ffffff", foreground: "#111827", accent: "#2563eb" });
    expect(flow).toContain('class="slidepix-mermaid"');
    expect(flow).toContain('width="100%"');
    expect(flow).toContain("--pele-accent:#2563eb");
    expect(flow).not.toContain("<script");

    const architecture = mermaidMarkup("architecture-beta\n  group api(cloud)[API]\n  service db(database)[DB] in api");
    expect(architecture).toContain("data-icon=\"database\"");
    expect(architecture).toContain('width="24"');
    expect(architecture).toContain('height="24"');
  });

  it("shows the parse error instead of injecting markup", () => {
    const markup = mermaidMarkup("flowchart TD\n  A[<script>alert(1)</script>]");
    expect(markup).not.toContain("<script>");
    expect(markup.length).toBeGreaterThan(0);
  });

  it("renders a mermaid element in the shared slide document", () => {
    const deck = createDeck("Diagram");
    deck.slides[0]!.elements.push(elementSchema.parse({
      id: "flow", morphKey: "flow", type: "mermaid",
      x: 80, y: 80, width: 640, height: 360, z: 1,
      source: "flowchart TD\n  Start --> Finish"
    }));
    const html = renderDeckDocument(deck, undefined, { mode: "present" });
    expect(html).toContain('class="slidepix-element slidepix-mermaid"');
    expect(html).toContain(".slidepix-mermaid>svg");
    expect(html).toContain("Start");
  });

  it("renders an indented mindmap", () => {
    const markup = mermaidMarkup("mindmap\n  root((SlidePix))\n    Editor\n    Export");
    expect(markup).toContain("pele-mindmap");
    expect(markup).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(markup).toContain("SlidePix");
    expect(markup).not.toContain("slidepix-placeholder");
  });
});
