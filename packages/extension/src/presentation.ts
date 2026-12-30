import { createServer, type Server } from "node:http";
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { URL } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { renderDeckDocument, type AssetResolver, type Deck, type MediaStorage } from "@slidepix/core";
import { readDeckBibliography } from "./bibliography-file";
import { resolveContainedMediaPath, resolveContainedMediaPathSync } from "./contained-media";

const MIME: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf"
};

const ASSET_CSP = "default-src 'none'";

export class PresentationServer {
  private server?: Server;
  private sockets = new Set<WebSocket>();
  private index = 0;
  private animationState: "initial" | "final" = "initial";
  private controlEpoch = 0;
  private inflightEcho?: { id: number; command: "next" | "previous" | "skip"; applied: boolean };
  readonly token = crypto.randomUUID();
  readonly startedAt = Date.now();
  port = 0;
  deck: Deck;

  constructor(
    deck: Deck,
    readonly deckPath: string,
    private readonly onState?: (index: number) => void,
    private readonly allowedLinkedRoots: string[] = [],
    private readonly loadDeck?: () => Promise<Deck | undefined> | Deck | undefined
  ) {
    this.deck = deck;
  }

  async start(): Promise<void> {
    if (this.server) return;
    const websocket = new WebSocketServer({ noServer: true });
    websocket.on("connection", (socket) => {
      this.sockets.add(socket);
      socket.send(JSON.stringify(this.connectionState()));
      socket.on("message", (data) => this.handleCommand(String(data)));
      socket.on("close", () => this.sockets.delete(socket));
    });
    this.server = createServer((request, response) => void this.respond(request.url ?? "/", response));
    this.server.on("upgrade", (request, socket, head) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/ws" || url.searchParams.get("token") !== this.token) return socket.destroy();
      websocket.handleUpgrade(request, socket, head, (ws) => websocket.emit("connection", ws, request));
    });
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(0, "127.0.0.1", () => resolve());
    });
    const address = this.server.address();
    this.port = typeof address === "object" && address ? address.port : 0;
  }

  url(pathname: string): string {
    return `http://127.0.0.1:${this.port}${pathname}?token=${encodeURIComponent(this.token)}`;
  }

  isRunning(): boolean {
    return Boolean(this.server?.listening);
  }

  hasAudience(): boolean {
    return [...this.sockets].some((socket) => socket.readyState === 1);
  }

  get slideIndex(): number {
    return this.index;
  }

  /** State sent to a socket when it connects, including after a deck reload. */
  connectionState(): { type: "state"; index: number; animationState: "initial" | "final" } {
    return { type: "state", index: this.index, animationState: this.animationState };
  }

  /** Keep the same port and token, then ask open audience pages to reload. */
  replaceDeck(deck: Deck): void {
    this.deck = deck;
    this.clampIndex();
    this.reloadAudience();
  }

  reloadAudience(): void {
    const message = JSON.stringify({ type: "reload", rev: Date.now() });
    for (const socket of this.sockets) if (socket.readyState === 1) socket.send(message);
  }

  private clampIndex(): void {
    const count = this.deck.slides.filter((slide) => !slide.hidden).length;
    this.index = count === 0 ? 0 : Math.min(this.index, count - 1);
  }

  /** Replace the startup snapshot with the deck the host considers current. */
  async adoptLatestDeck(): Promise<void> {
    if (!this.loadDeck) return;
    try {
      const loaded = await this.loadDeck();
      if (!loaded) return;
      this.deck = loaded;
      this.clampIndex();
    } catch {
      // Keep the last good deck when the saved file cannot be read.
    }
  }

  show(index: number): void {
    const count = this.deck.slides.filter((slide) => !slide.hidden).length;
    if (count === 0 || !Number.isInteger(index)) return;
    const next = Math.max(0, Math.min(count - 1, index));
    if (next === this.index) return;
    const backward = next < this.index;
    this.index = next;
    this.broadcast(backward ? "final" : "initial");
  }

  command(command: "next" | "previous" | "first" | "last" | "skip"): void {
    const count = this.deck.slides.filter((slide) => !slide.hidden).length;
    if (count === 0) {
      this.index = 0;
      return;
    }
    const previousIndex = this.index;
    if (command === "next" || command === "skip") this.index = Math.min(count - 1, this.index + 1);
    if (command === "previous") this.index = Math.max(0, this.index - 1);
    if (command === "first") this.index = 0;
    if (command === "last") this.index = Math.max(0, count - 1);
    if (this.index !== previousIndex) this.broadcast(command === "previous" || command === "skip" ? "final" : "initial");
  }

  control(command: "next" | "previous" | "skip-slide"): void {
    const echoed = command === "skip-slide" ? "skip" : command;
    const open = [...this.sockets].filter((socket) => socket.readyState === 1);
    if (!open.length) {
      this.inflightEcho = undefined;
      this.command(echoed);
      return;
    }
    const id = ++this.controlEpoch;
    this.inflightEcho = { id, command: echoed, applied: false };
    const message = JSON.stringify({ type: "control", command, id });
    for (const socket of open) socket.send(message);
  }

  dispose(): void {
    for (const socket of this.sockets) socket.close();
    this.server?.close();
    this.server = undefined;
  }

  private handleCommand(raw: string): void {
    try {
      const message = JSON.parse(raw) as { type?: string; command?: string; echo?: number };
      if (message.type !== "command" || !["next", "previous", "first", "last", "skip"].includes(message.command ?? "")) return;
      const command = message.command as "next" | "previous" | "first" | "last" | "skip";
      if (typeof message.echo === "number") {
        const inflight = this.inflightEcho;
        if (!inflight || message.echo !== inflight.id || command !== inflight.command || inflight.applied) return;
        inflight.applied = true;
      }
      this.command(command);
    } catch { /* ignore malformed client messages */ }
  }

  private broadcast(animationState: "initial" | "final" = "initial"): void {
    this.animationState = animationState;
    const message = JSON.stringify({ type: "state", index: this.index, animationState });
    for (const socket of this.sockets) if (socket.readyState === 1) socket.send(message);
    this.onState?.(this.index);
  }

  private async respond(rawUrl: string, response: import("node:http").ServerResponse): Promise<void> {
    const url = new URL(rawUrl, "http://127.0.0.1");
    if (url.searchParams.get("token") !== this.token) return send(response, 403, "text/plain", "Forbidden");
    try {
      if (!url.pathname.startsWith("/asset/")) await this.adoptLatestDeck();
      if (url.pathname.startsWith("/asset/")) {
        const reference = decodeURIComponent(url.pathname.slice("/asset/".length));
        const storage: MediaStorage = url.searchParams.get("storage") === "linked" ? "linked" : "embedded";
        const roots = this.allowedLinkedRoots.length ? this.allowedLinkedRoots : undefined;
        const filePath = await resolveContainedMediaPath(this.deckPath, reference, storage, roots);
        const bytes = await readFile(filePath);
        const extension = extname(filePath).toLowerCase();
        const svg = extension === ".svg";
        const body = svg ? sanitizeSvg(bytes) : bytes;
        const contentType = svg ? "image/svg+xml" : MIME[extension] ?? "application/octet-stream";
        return send(response, 200, contentType, body, { "Content-Security-Policy": ASSET_CSP });
      }
      const roots = this.allowedLinkedRoots.length ? this.allowedLinkedRoots : undefined;
      const bibliographySource = await readDeckBibliography(this.deckPath, this.deck.bibliography, roots ?? []);
      const asset: AssetResolver = (reference, storage) => {
        const storageMode = storage === "linked" ? "linked" : "embedded";
        let version = "0";
        try {
          version = String(statSync(resolveContainedMediaPathSync(this.deckPath, reference, storageMode, roots)).mtimeMs);
        } catch { /* a missing file keeps a stable url */ }
        return `${this.url(`/asset/${encodeURIComponent(reference)}`)}&storage=${storageMode}&v=${version}`;
      };
      if (url.pathname === "/audience") {
        const html = renderDeckDocument(this.deck, asset, { mode: "present", bibliographySource }).replace("</body>", `${audienceBridge(this.port, this.token)}</body>`);
        return send(response, 200, "text/html; charset=utf-8", html);
      }
      if (url.pathname === "/print") return send(response, 200, "text/html; charset=utf-8", renderDeckDocument(this.deck, asset, { mode: "print", bibliographySource }));
      if (url.pathname === "/contact") {
        const ids = url.searchParams.get("ids")?.split(",").filter(Boolean);
        const columns = Number(url.searchParams.get("columns")) || undefined;
        return send(response, 200, "text/html; charset=utf-8", renderDeckDocument(this.deck, asset, { mode: "contact", selectedSlideIds: ids, columns, bibliographySource }));
      }
      if (url.pathname === "/frame") {
        return send(response, 200, "text/html; charset=utf-8", renderPresenterFrame(this.deck, Number(url.searchParams.get("index")) || 0, asset, bibliographySource));
      }
      send(response, 404, "text/plain", "Not found");
    } catch {
      send(response, 500, "text/plain", "Render error");
    }
  }
}

function audienceBridge(port: number, token: string): string {
  return `<script>(function(){const socket=new WebSocket('ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}');function command(c,echo){if(c==='next'&&window.slidepixAdvance?.())return;const payload={type:'command',command:c};if(echo!=null)payload.echo=echo;socket.send(JSON.stringify(payload))}function skipSlide(echo){if(window.slidepixComplete?.())return;const payload={type:'command',command:'skip'};if(echo!=null)payload.echo=echo;socket.send(JSON.stringify(payload))}socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.type==='reload'){const next=new URL(location.href);next.searchParams.set('rev',String(m.rev||Date.now()));location.replace(next.href);return}if(m.type==='state')window.slidepixShow?.(m.index,m.animationState);if(m.type==='control'){if(m.command==='skip-slide')skipSlide(m.id);else command(m.command,m.id)}};addEventListener('keydown',e=>{if(e.key==='ArrowRight'&&e.shiftKey){e.preventDefault();skipSlide();return}const c=['ArrowRight','ArrowDown',' ','PageDown'].includes(e.key)?'next':['ArrowLeft','ArrowUp','PageUp'].includes(e.key)?'previous':null;if(c){e.preventDefault();command(c)}});addEventListener('click',e=>{if(window.slidepixHtmlHold||e.target.closest?.('audio,video,iframe,.slidepix-audio-controls,.slidepix-audio'))return;command('next')})})();</script>`;
}

function sanitizeSvg(bytes: Uint8Array): Buffer {
  const text = Buffer.from(bytes).toString("utf8")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "");
  return Buffer.from(text);
}

export function renderPresenterFrame(deck: Deck, index: number, resolveAsset: AssetResolver = (value) => value, bibliographySource = ""): string {
  const target = deck.slides.filter((slide) => !slide.hidden)[index];
  return target
    ? renderDeckDocument(deck, resolveAsset, { mode: "frame", selectedSlideIds: [target.id], bibliographySource })
    : emptyFrameDocument(deck);
}

function emptyFrameDocument(deck: Deck): string {
  const background = cssValue(deck.theme.background);
  const foreground = cssValue(deck.theme.foreground);
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{height:100%;margin:0;background:${background};color:${foreground};font:16px system-ui;display:grid;place-items:center}</style></head><body>End of presentation</body></html>`;
}

function cssValue(value: string): string {
  return value.replace(/[;{}<>"']/g, "");
}

function send(response: import("node:http").ServerResponse, status: number, contentType: string, body: string | Uint8Array, extra: Record<string, string> = {}): void {
  response.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0",
    "X-Content-Type-Options": "nosniff",
    ...extra
  });
  response.end(body);
}
