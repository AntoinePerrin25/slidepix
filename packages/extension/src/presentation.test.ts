import { describe, expect, it } from "vitest";
import { createDeck, duplicateSlide } from "@slidepix/core";
import { PresentationServer, renderPresenterFrame } from "./presentation";

describe("PresentationServer navigation", () => {
  it("broadcasts only when the visible slide index changes", () => {
    const deck = createDeck("Navigation boundary");
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    const states: number[] = [];
    const server = new PresentationServer(deck, "/unused.slidepix.json", (index) => states.push(index));

    server.command("next");
    server.command("next");
    server.command("previous");
    server.command("previous");

    expect(states).toEqual([1, 0]);
  });

  it("opens forward slides at their initial step and previous slides at their completed step", () => {
    const deck = createDeck("Animation navigation");
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    const sent: string[] = [];
    const server = new PresentationServer(deck, "/unused.slidepix.json");
    const socket = { readyState: 1, send: (message: string) => sent.push(message) };
    (server as unknown as { sockets: Set<typeof socket> }).sockets.add(socket);

    server.command("next");
    server.command("previous");

    expect(sent.map((message) => JSON.parse(message).animationState)).toEqual(["initial", "final"]);
  });

  it("renders a stable end-of-deck frame instead of accidentally rendering every slide", () => {
    const deck = createDeck("Presenter frame boundary");
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    const html = renderPresenterFrame(deck, 99);

    expect(html).toContain("End of presentation");
    expect(html).not.toContain("slidepix-slide");
    expect(html).toContain("background:#ffffff");
  });

  it("reloads a connected audience without changing the session token", () => {
    const deck = createDeck("Hot reload");
    const server = new PresentationServer(deck, "/talks/fourier.slidepix.json");
    const sent: string[] = [];
    const socket = { readyState: 1, send: (message: string) => sent.push(message) };
    (server as unknown as { sockets: Set<typeof socket> }).sockets.add(socket);
    const token = server.token;
    const next = createDeck("Updated");
    next.slides.push(duplicateSlide(next.slides[0]!));

    server.replaceDeck(next);
    server.command("next");

    expect(server.token).toBe(token);
    expect(server.deck).toBe(next);
    expect(JSON.parse(sent[0]!).type).toBe("reload");
    expect(JSON.parse(sent[1]!).index).toBe(1);
  });

  it("serves the saved deck instead of the snapshot taken when Present started", async () => {
    const stale = createDeck("Stale");
    const saved = createDeck("Saved");
    saved.slides.push(duplicateSlide(saved.slides[0]!));
    const server = new PresentationServer(stale, "/talks/fourier.slidepix.json", undefined, [], async () => saved);

    await server.adoptLatestDeck();
    server.command("next");

    expect(server.deck.slides).toHaveLength(2);
    expect(server.deck.metadata.title).toBe("Saved");
  });

  it("opens the next slide with its timeline already finished", () => {
    const deck = createDeck("Skip animations");
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    const sent: string[] = [];
    const server = new PresentationServer(deck, "/unused.slidepix.json");
    const socket = { readyState: 1, send: (message: string) => sent.push(message) };
    (server as unknown as { sockets: Set<typeof socket> }).sockets.add(socket);

    server.command("skip");
    server.command("skip");

    expect(sent.map((message) => JSON.parse(message))).toEqual([
      { type: "state", index: 1, animationState: "final" }
    ]);
  });

  it("finishes the current audience slide before a second skip moves on", async () => {
    const server = new PresentationServer(createDeck("Audience skip"), "/unused.slidepix.json");
    await server.start();
    try {
      const response = await fetch(server.url("/audience"));
      const html = await response.text();
      expect(html).toContain("function skipSlide(echo)");
      expect(html).toContain("window.slidepixComplete?.()");
      expect(html).toContain("e.key==='ArrowRight'&&e.shiftKey");
      expect(html).toContain("{type:'command',command:'skip'}");
      expect(html).toContain("m.command==='skip-slide'");
    } finally {
      server.dispose();
    }
  });

  it("falls back to a finished next slide when skip has no audience connection", () => {
    const deck = createDeck("Presenter skip fallback");
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    const sent: string[] = [];
    const server = new PresentationServer(deck, "/unused.slidepix.json");
    const socket = { readyState: 1, send: (message: string) => sent.push(message) };

    server.control("skip-slide");
    (server as unknown as { sockets: Set<typeof socket> }).sockets.add(socket);
    server.command("previous");

    expect(JSON.parse(sent[0]!)).toEqual({ type: "state", index: 0, animationState: "final" });
  });

  it("falls back to slide navigation when presenter control has no audience connection", () => {
    const deck = createDeck("Presenter fallback");
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    const states: number[] = [];
    const server = new PresentationServer(deck, "/unused.slidepix.json", (index) => states.push(index));

    server.control("next");

    expect(states).toEqual([1]);
  });

  it("keeps the current animation state when a socket connects again", () => {
    const deck = createDeck("Reconnect");
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    const server = new PresentationServer(deck, "/unused.slidepix.json");
    server.command("next");
    server.command("previous");
    expect(server.connectionState()).toEqual({ type: "state", index: 0, animationState: "final" });
  });

  it("applies one echoed step when two audience sockets answer the same click", () => {
    const deck = createDeck("Two audiences");
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    const states: number[] = [];
    const server = new PresentationServer(deck, "/unused.slidepix.json", (index) => states.push(index));
    const sent: string[] = [];
    const socket = { readyState: 1, send: (message: string) => sent.push(message) };
    const sockets = (server as unknown as { sockets: Set<typeof socket> }).sockets;
    sockets.add(socket);
    sockets.add({ readyState: 1, send: (message: string) => sent.push(message) });

    server.control("next");
    const control = JSON.parse(sent[0]!) as { type: string; id: number; command: string };
    const receive = (server as unknown as { handleCommand(raw: string): void }).handleCommand.bind(server);
    receive(JSON.stringify({ type: "command", command: "next", echo: control.id }));
    receive(JSON.stringify({ type: "command", command: "next", echo: control.id }));

    expect(control).toMatchObject({ type: "control", command: "next" });
    expect(states).toEqual([1]);
    expect(server.slideIndex).toBe(1);
  });

  it("serves SVG without script and hides filesystem paths from HTTP 500 responses", async () => {
    const { mkdtemp, mkdir, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { deckAssetDirectory } = await import("@slidepix/core/assets");
    const root = await mkdtemp(path.join(tmpdir(), "slidepix-present-"));
    const deckPath = path.join(root, "talk.slidepix.json");
    const assets = deckAssetDirectory(deckPath);
    await mkdir(assets);
    await writeFile(path.join(assets, "picture.svg"), `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(location.search)</script><rect width="1" height="1"/></svg>`);
    const server = new PresentationServer(createDeck("SVG"), deckPath);
    await server.start();
    try {
      const image = await fetch(`${server.url(`/asset/${encodeURIComponent("picture.svg")}`)}&storage=embedded`);
      expect(image.headers.get("content-security-policy")).toContain("default-src 'none'");
      expect(image.headers.get("content-type")).toContain("image/svg+xml");
      const body = await image.text();
      expect(body).not.toContain("<script");
      expect(body).toContain("<rect");
      const missing = await fetch(server.url(`/asset/${encodeURIComponent("missing.png")}`));
      expect(missing.status).toBe(500);
      const failure = await missing.text();
      expect(failure).toBe("Render error");
      expect(failure).not.toContain(root);
    } finally {
      server.dispose();
    }
  });
});
