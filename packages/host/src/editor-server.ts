import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import type { HostToWebviewMessage, MediaStorage, WebviewToHostMessage } from "@slidepix/core";
import { resolveMediaPath } from "@slidepix/core/assets";
import { isInside } from "./files.js";

export interface EditorPage {
  key: string;
  deckPath: string;
  linkedRoots: string[];
  token: string;
}

export class EditorServer {
  private server?: ReturnType<typeof createServer>;
  private sockets?: WebSocketServer;
  private port = 0;
  private readonly pages = new Map<string, EditorPage>();
  private readonly clients = new Map<string, Set<WebSocket>>();
  private readonly presenterHtml = new Map<string, string>();
  readonly mediaDir: string;

  constructor(mediaDir: string, private readonly onClientMessage: (key: string, message: WebviewToHostMessage | { command: "next" | "previous" | "first" | "last" }) => void) {
    this.mediaDir = mediaDir;
  }

  async start(): Promise<void> {
    if (this.server) return;
    const sockets = new WebSocketServer({ noServer: true });
    this.sockets = sockets;
    const server = createServer((request, response) => { void this.route(request, response); });
    server.on("upgrade", (request, socket, head) => {
      const page = this.pageFrom(request.url ?? "");
      if (!page || !request.url?.includes("/session")) {
        socket.destroy();
        return;
      }
      sockets.handleUpgrade(request, socket, head, (client) => {
        const set = this.clients.get(page.token) ?? new Set<WebSocket>();
        set.add(client);
        this.clients.set(page.token, set);
        client.on("message", (data) => {
          try {
            const parsed = JSON.parse(String(data)) as WebviewToHostMessage | { command?: string };
            if (parsed && typeof parsed === "object" && "version" in parsed && parsed.version === 2) this.onClientMessage(page.key, parsed);
            else if (parsed && typeof parsed === "object" && "command" in parsed && (parsed.command === "next" || parsed.command === "previous" || parsed.command === "first" || parsed.command === "last")) this.onClientMessage(page.key, { command: parsed.command });
          } catch {
            client.close();
          }
        });
        client.on("close", () => set.delete(client));
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    this.server = server;
    const address = server.address();
    this.port = address && typeof address === "object" ? address.port : 0;
  }

  open(key: string, deckPath: string, linkedRoots: string[]): EditorPage {
    const existing = [...this.pages.values()].find((page) => page.key === key);
    if (existing) {
      existing.deckPath = deckPath;
      existing.linkedRoots = linkedRoots;
      return existing;
    }
    const page: EditorPage = { key, deckPath, linkedRoots, token: randomBytes(24).toString("base64url") };
    this.pages.set(page.token, page);
    return page;
  }

  editorUrl(page: EditorPage): string {
    return `http://127.0.0.1:${this.port}/s/${page.token}/editor`;
  }

  presenterUrl(page: EditorPage): string {
    return `http://127.0.0.1:${this.port}/s/${page.token}/presenter`;
  }

  assetUris(page: EditorPage): { uri: string; linkedUri: string } {
    const origin = `http://127.0.0.1:${this.port}/s/${page.token}`;
    return { uri: `${origin}/embedded/`, linkedUri: `${origin}/linked/` };
  }

  setPresenterHtml(key: string, html: string): void {
    const page = [...this.pages.values()].find((item) => item.key === key);
    if (!page) return;
    this.presenterHtml.set(page.token, injectHostBridge(html, `http://127.0.0.1:${this.port}`));
  }

  send(key: string, message: HostToWebviewMessage | { type: string; index?: number }): void {
    const page = [...this.pages.values()].find((item) => item.key === key);
    if (!page) return;
    const payload = JSON.stringify(message);
    for (const client of this.clients.get(page.token) ?? []) {
      if (client.readyState === client.OPEN) client.send(payload);
    }
  }

  entries(): EditorPage[] {
    return [...this.pages.values()];
  }

  close(key: string): void {
    for (const [token, page] of this.pages) {
      if (page.key !== key) continue;
      for (const client of this.clients.get(token) ?? []) client.close();
      this.clients.delete(token);
      this.presenterHtml.delete(token);
      this.pages.delete(token);
    }
  }

  dispose(): void {
    for (const set of this.clients.values()) for (const client of set) client.close();
    this.sockets?.close();
    this.server?.close();
  }

  private pageFrom(url: string): EditorPage | undefined {
    const match = /^\/s\/([^/]+)\//.exec(url.split("?")[0] ?? "");
    return match ? this.pages.get(match[1] ?? "") : undefined;
  }

  private async route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const page = this.pageFrom(url.pathname);
    if (!page) {
      response.writeHead(401, { "content-type": "text/plain", "cache-control": "no-store" });
      response.end("Unauthorized");
      return;
    }
    const rest = url.pathname.replace(`/s/${page.token}`, "") || "/";
    if (rest === "/editor") {
      const html = editorHtml(this.port, page.token);
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      response.end(html);
      return;
    }
    if (rest === "/presenter") {
      const html = this.presenterHtml.get(page.token) ?? "<!doctype html><title>SlidePix Presenter</title><p>Open Presenter from the editor.</p>";
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      response.end(html);
      return;
    }
    if (rest.startsWith("/media/")) {
      const relative = decodeURIComponent(rest.slice("/media/".length));
      const absolute = path.resolve(this.mediaDir, relative);
      if (!relative || !isInside(this.mediaDir, absolute)) {
        response.writeHead(404);
        response.end();
        return;
      }
      try {
        const bytes = await readFile(absolute);
        response.writeHead(200, { "content-type": contentType(absolute), "cache-control": "no-store" });
        response.end(bytes);
      } catch {
        response.writeHead(404, { "cache-control": "no-store" });
        response.end();
      }
      return;
    }
    const embedded = rest.startsWith("/embedded/") ? rest.slice("/embedded/".length) : undefined;
    const linked = rest.startsWith("/linked/") ? rest.slice("/linked/".length) : undefined;
    if (embedded !== undefined || linked !== undefined) {
      try {
        const reference = decodeURIComponent(embedded ?? linked ?? "");
        const storage: MediaStorage = embedded !== undefined ? "embedded" : "linked";
        const absolute = resolveMediaPath(page.deckPath, reference, storage, page.linkedRoots);
        const bytes = await readFile(absolute);
        response.writeHead(200, { "content-type": contentType(absolute), "cache-control": "no-store" });
        response.end(bytes);
      } catch {
        response.writeHead(404, { "cache-control": "no-store" });
        response.end();
      }
      return;
    }
    response.writeHead(404);
    response.end();
  }
}

export function injectHostBridge(html: string, origin = "http://127.0.0.1"): string {
  const nonce = /nonce="([^"]+)"/.exec(html)?.[1] ?? "";
  const script = `<script${nonce ? ` nonce="${nonce}"` : ""}>${HOST_BRIDGE}</script>`;
  let next = html.includes("<head>") ? html.replace("<head>", `<head>${script}`) : `${script}${html}`;
  const ws = origin.replace(/^http/, "ws");
  if (!next.includes("connect-src")) next = next.replace(`script-src 'nonce-${nonce}'`, `connect-src ${origin} ${ws}; script-src 'nonce-${nonce}'`);
  return next;
}

const HOST_BRIDGE = `(() => {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(protocol + "//" + location.host + location.pathname.replace(/\\/(editor|presenter)$/, "/session"));
  const pending = [];
  window.acquireVsCodeApi = () => ({
    postMessage(message) {
      const payload = JSON.stringify(message);
      if (socket.readyState === 1) socket.send(payload);
      else pending.push(payload);
    },
    getState() { return undefined; },
    setState() {}
  });
  socket.addEventListener("open", () => { while (pending.length) socket.send(pending.shift()); });
  socket.addEventListener("message", (event) => {
    const data = JSON.parse(String(event.data));
    window.dispatchEvent(new MessageEvent("message", { data }));
  });
})();`;

function editorHtml(port: number, token: string): string {
  const nonce = randomBytes(16).toString("hex");
  const origin = `http://127.0.0.1:${port}`;
  const base = `${origin}/s/${token}`;
  return `<!doctype html><html><head><script nonce="${nonce}">${HOST_BRIDGE}</script><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${origin} data: blob:; media-src ${origin} blob:; font-src ${origin}; style-src ${origin} 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src ${origin} ws://127.0.0.1:${port} data: blob:;"><link rel="stylesheet" href="${base}/media/webview.css"></head><body data-media="${base}/media/"><script nonce="${nonce}" type="module" src="${base}/media/webview.js"></script></body></html>`;
}

function contentType(filePath: string): string {
  const extension = path.extname(filePath).toLowerCase();
  const types: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".css": "text/css", ".js": "text/javascript", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".bib": "text/plain", ".json": "application/json" };
  return types[extension] ?? "application/octet-stream";
}
