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
      expect(html).toContain("function skipSlide()");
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
});
