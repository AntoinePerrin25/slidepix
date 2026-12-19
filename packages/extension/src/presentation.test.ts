import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createDeck, duplicateSlide } from "@slidepix/core";
import { deckAssetDirectory } from "@slidepix/core/assets";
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

  it("jumps to a visible slide from the presenter overview", () => {
    const deck = createDeck("Overview jump");
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    const states: number[] = [];
    const server = new PresentationServer(deck, "/unused.slidepix.json", (index) => states.push(index));

    server.show(2);
    server.show(2);
    server.show(0);
    server.show(9);

    expect(states).toEqual([2, 0, 2]);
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

  it("refuses HTTP and WebSocket clients that do not present the session token", async () => {
    const server = new PresentationServer(createDeck("Token"), "/talks/talk.slidepix.json");
    await server.start();
    try {
      const listening = (server as unknown as { server: { address(): { address: string } | null } }).server.address();
      expect(listening?.address).toBe("127.0.0.1");
      const missing = await fetch(`http://127.0.0.1:${server.port}/audience`);
      const wrong = await fetch(`http://127.0.0.1:${server.port}/audience?token=wrong`);
      expect(missing.status).toBe(403);
      expect(wrong.status).toBe(403);
      expect(missing.headers.get("cache-control")).toContain("no-store");
      expect(await missing.text()).toBe("Forbidden");
      const allowed = await fetch(server.url("/audience"));
      expect(allowed.status).toBe(200);
      expect(await allowed.text()).toContain("slidepix-slide");
      const unknown = await fetch(server.url("/missing"));
      expect(unknown.status).toBe(404);

      const rejected = await new Promise<string>((resolve) => {
        const socket = new WebSocket(`ws://127.0.0.1:${server.port}/ws?token=wrong`);
        const finish = (reason: string) => {
          clearTimeout(timer);
          socket.terminate();
          resolve(reason);
        };
        const timer = setTimeout(() => finish("timeout"), 1000);
        socket.on("message", () => finish("message"));
        socket.on("error", () => finish("error"));
        socket.on("close", () => finish("close"));
        socket.on("unexpected-response", () => finish("unexpected"));
      });
      expect(rejected).not.toBe("message");

      const accepted = await new Promise<string>((resolve, reject) => {
        const socket = new WebSocket(server.url("/ws").replace("http://", "ws://"));
        socket.once("message", (data) => {
          socket.close();
          resolve(String(data));
        });
        socket.once("error", reject);
      });
      expect(JSON.parse(accepted)).toMatchObject({ type: "state", index: 0, animationState: "initial" });
    } finally {
      server.dispose();
    }
  });

  it("skips hidden slides, clamps an empty deck, and keeps the last good deck when reload fails", async () => {
    const deck = createDeck("Visible");
    const hidden = duplicateSlide(deck.slides[0]!);
    hidden.hidden = true;
    deck.slides.push(hidden, duplicateSlide(deck.slides[0]!));
    const server = new PresentationServer(deck, "/unused.slidepix.json", undefined, [], async () => {
      throw new Error("unreadable");
    });
    server.command("next");
    server.command("last");
    expect(server.slideIndex).toBe(1);
    server.command("first");
    expect(server.slideIndex).toBe(0);
    deck.slides.forEach((slide) => {
      slide.hidden = true;
    });
    server.replaceDeck(deck);
    server.command("last");
    server.command("next");
    expect(server.slideIndex).toBe(0);
    await server.adoptLatestDeck();
    expect(server.deck.metadata.title).toBe("Visible");
  });

  it("ignores a malformed command and an echo that does not match the click in flight", () => {
    const deck = createDeck("Echo");
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    const server = new PresentationServer(deck, "/unused.slidepix.json");
    const socket = { readyState: 1, send: () => undefined };
    (server as unknown as { sockets: Set<typeof socket> }).sockets.add(socket);
    server.control("next");
    const receive = (server as unknown as { handleCommand(raw: string): void }).handleCommand.bind(server);
    receive("not-json");
    receive(JSON.stringify({ type: "command" }));
    receive(JSON.stringify({ type: "command", command: "explode" }));
    receive(JSON.stringify({ type: "command", command: "previous", echo: 1 }));
    expect(server.slideIndex).toBe(0);
    receive(JSON.stringify({ type: "command", command: "next", echo: 1 }));
    expect(server.slideIndex).toBe(1);
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    receive(JSON.stringify({ type: "command", command: "last" }));
    expect(server.slideIndex).toBe(2);
    receive(JSON.stringify({ type: "command", command: "first" }));
    expect(server.slideIndex).toBe(0);
    expect(server.hasAudience()).toBe(true);
    (server as unknown as { sockets: Set<{ readyState: number }> }).sockets.add({ readyState: 3 });
    expect(server.hasAudience()).toBe(true);
    (server as unknown as { sockets: Set<typeof socket> }).sockets.delete(socket);
    expect(server.hasAudience()).toBe(false);
    (server as unknown as { sockets: Set<typeof socket> }).sockets.add(socket);
    (server as unknown as { broadcast(): void }).broadcast();
    expect(server.connectionState()).toMatchObject({ animationState: "initial" });
  });

  it("strips theme CSS injection from the end frame and active content from SVG assets", async () => {
    const deck = createDeck("Frame");
    deck.theme.background = "red;</style><script>alert(1)</script>";
    deck.theme.foreground = "blue\"onload='alert(1)'";
    const frame = renderPresenterFrame(deck, 9);
    expect(frame).toContain("End of presentation");
    expect(frame).toContain("background:red/stylescriptalert(1)/script");
    expect(frame).toContain("color:blueonload=alert(1)");
    expect(frame).not.toContain("<script");
    expect(frame.match(/<\/style>/g)).toHaveLength(1);

    const root = await mkdtemp(path.join(tmpdir(), "slidepix-svg-"));
    const deckPath = path.join(root, "talk.slidepix.json");
    const assets = deckAssetDirectory(deckPath);
    await mkdir(assets);
    await writeFile(path.join(assets, "picture.svg"), `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject>x</foreignObject><rect onclick="alert(1)" href="javascript:alert(1)" width="1" height="1"/></svg>`);
    const outside = path.join(root, "secret.txt");
    await writeFile(outside, "secret");
    const server = new PresentationServer(deck, deckPath, undefined, [root]);
    await server.start();
    try {
      const image = await fetch(`${server.url(`/asset/${encodeURIComponent("picture.svg")}`)}&storage=embedded`);
      const body = await image.text();
      expect(body).not.toMatch(/foreignObject|onclick|javascript:/i);
      expect(body).toContain("<rect");
      const escaped = await fetch(server.url(`/asset/${encodeURIComponent("../secret.txt")}`));
      expect(escaped.status).toBe(500);
      expect(await escaped.text()).toBe("Render error");
      const linked = await fetch(`${server.url(`/asset/${encodeURIComponent("secret.txt")}`)}&storage=linked`);
      expect(linked.status).toBe(200);
      expect(await linked.text()).toBe("secret");
      const disguised = await fetch(`${server.url(`/asset/${encodeURIComponent("../secret.txt")}`)}&storage=LINKED`);
      expect(disguised.status).toBe(500);
    } finally {
      server.dispose();
    }
  });

  it("serves print, contact, and frame documents without speaker notes", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "slidepix-routes-"));
    const deckPath = path.join(root, "talk.slidepix.json");
    const assets = deckAssetDirectory(deckPath);
    await mkdir(assets);
    await writeFile(path.join(assets, "picture.png"), "pixels");
    const deck = createDeck("Routes");
    deck.slides[0]!.notes = "SPEAKER_ONLY_NOTE";
    deck.slides[0]!.elements.push({
      id: "picture", morphKey: "picture", type: "image", src: "picture.png", storage: "embedded",
      x: 0, y: 0, width: 100, height: 100, rotation: 0, opacity: 1, z: 1, locked: false, hidden: false,
      crop: { x: 0, y: 0, width: 1, height: 1 }, borderRadius: 0, edgeFade: 0,
      border: { width: 0, color: "transparent" }, lockAspectRatio: true
    }, {
      id: "missing", morphKey: "missing", type: "image", src: "missing.png", storage: "linked",
      x: 20, y: 0, width: 100, height: 100, rotation: 0, opacity: 1, z: 1, locked: false, hidden: false,
      crop: { x: 0, y: 0, width: 1, height: 1 }, borderRadius: 0, edgeFade: 0,
      border: { width: 0, color: "transparent" }, lockAspectRatio: true
    });
    deck.slides.push(duplicateSlide(deck.slides[0]!));
    const server = new PresentationServer(deck, deckPath);
    await server.start();
    try {
      expect(server.isRunning()).toBe(true);
      expect(server.hasAudience()).toBe(false);
      await server.start();
      const print = await fetch(server.url("/print"));
      expect(print.status).toBe(200);
      expect(await print.text()).not.toContain("SPEAKER_ONLY_NOTE");
      const contact = await fetch(`${server.url("/contact")}&columns=2&ids=${deck.slides[0]!.id}`);
      expect((await contact.text())).toContain("slidepix-slide");
      const frame = await fetch(`${server.url("/frame")}&index=1`);
      expect(await frame.text()).toContain("slidepix-slide");
      expect(await (await fetch(`${server.url("/frame")}&index=9`)).text()).toContain("End of presentation");
      const audience = await (await fetch(server.url("/audience"))).text();
      expect(audience).toContain("storage=embedded");
      expect(audience).toMatch(/picture\.png\?token=[^"&]+&amp;storage=embedded&amp;v=\d+/);
      expect(audience).toContain("missing.png");
      expect(audience).toContain("storage=linked");
      expect(audience).toContain("v=0");
      expect(audience).not.toContain("SPEAKER_ONLY_NOTE");
    } finally {
      server.dispose();
      expect(server.isRunning()).toBe(false);
    }
  });

  it("does not put speaker notes in the audience document", async () => {
    const deck = createDeck("Notes");
    deck.slides[0]!.notes = "SPEAKER_ONLY_NOTE";
    const server = new PresentationServer(deck, "/talks/talk.slidepix.json");
    await server.start();
    try {
      const response = await fetch(server.url("/audience"));
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await response.text()).not.toContain("SPEAKER_ONLY_NOTE");
    } finally {
      server.dispose();
    }
  });

  it("treats a request without a url as the site root", async () => {
    const server = new PresentationServer(createDeck("Missing url"), "/unused.slidepix.json");
    await server.start();
    try {
      const httpServer = (server as unknown as { server: import("node:http").Server }).server;
      const statuses: number[] = [];
      const response = {
        writeHead(status: number) { statuses.push(status); },
        end() { /* the fallback response is discarded */ }
      };
      httpServer.emit("request", { url: undefined }, response);
      expect(statuses).toEqual([403]);
      let destroyed = false;
      httpServer.emit("upgrade", { url: undefined }, { destroy() { destroyed = true; } }, Buffer.alloc(0));
      expect(destroyed).toBe(true);
    } finally {
      server.dispose();
    }
  });
});
