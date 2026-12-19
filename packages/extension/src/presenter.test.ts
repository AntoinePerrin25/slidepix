import { describe, expect, it } from "vitest";
import { createDeck, duplicateSlide } from "@slidepix/core";
import { presenterHtml } from "./presenter";

describe("presenter panel HTML", () => {
  it("double-buffers frame changes and rejects stale rapid-click loads", () => {
    const html = presenterHtml({ port: 8123, url: (pathname) => `http://127.0.0.1:8123${pathname}?token=test` }, createDeck("Presenter"));

    expect(html).toContain("function swapFrame");
    expect(html).toContain("shell.dataset.request!==request");
    expect(html).toContain("if(frame!==next)frame.remove()");
    expect(html).toContain("swapFrame('current',i)");
    expect(html).toContain("swapFrame('next',i+1)");
    expect(html).toContain(".frame-shell{position:relative");
    expect(html).toContain("background:#ffffff");
    expect(html).toContain("Skip to next");
    expect(html).toContain('data-command="skip"');
    expect(html).toContain("0 animations");
    expect(html).toContain("function animationLabel");
    expect(html).toContain("e.key==='Escape'");
    expect(html).toContain('id="overview"');
    expect(html).toContain("background:var(--vscode-editor-background,#1e1e1e)");
    expect(html).toContain("command:'show'");
    expect(html).toContain("e.key==='ArrowRight'&&e.shiftKey");
    expect(html).toContain("command:'skip-slide'");
    expect(html).toContain("e.data.type==='deck'");
  });

  it("reopens at the session index and keeps the session timer", () => {
    const deck = createDeck("Presenter");
    deck.slides[0]!.notes = "Opening notes";
    const next = duplicateSlide(deck.slides[0]!);
    next.notes = "Second notes";
    deck.slides.push(next);
    const startedAt = 1_700_000_000_000;
    const html = presenterHtml({ port: 8123, url: (pathname) => `http://127.0.0.1:8123${pathname}?token=test`, startedAt }, deck, 1);

    expect(html).toContain('id="current"><iframe src="http://127.0.0.1:8123/frame?token=test&index=1"');
    expect(html).toContain("Second notes");
    expect(html).toContain(`let started=${startedAt}`);
  });
});
