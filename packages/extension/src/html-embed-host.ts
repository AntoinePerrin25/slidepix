import { createServer, type Server } from "node:http";
import { HTML_EMBED_CSP, HTML_EMBED_MAX, htmlEmbedDocument } from "@slidepix/core";

const EMBED_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": `sandbox allow-scripts allow-forms; ${HTML_EMBED_CSP}`,
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
} as const;

/** Loopback host that serves sandboxed HTML embeds with their own CSP, so the editor nonce policy cannot block them. */
export class HtmlEmbedHost {
  readonly token = crypto.randomUUID();
  port = 0;
  private server?: Server;
  private readonly documents = new Map<string, string>();

  async start(): Promise<void> {
    if (this.server) return;
    this.server = createServer((request, response) => this.respond(request.url ?? "/", response));
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(0, "127.0.0.1", () => resolve());
    });
    const address = this.server.address();
    this.port = typeof address === "object" && address ? address.port : 0;
  }

  origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  set(key: string, html: string): void {
    this.documents.set(key, html.length > HTML_EMBED_MAX ? html.slice(0, HTML_EMBED_MAX) : html);
  }

  dispose(): void {
    this.server?.close();
    this.server = undefined;
    this.documents.clear();
    this.port = 0;
  }

  private respond(rawUrl: string, response: import("node:http").ServerResponse): void {
    const url = new URL(rawUrl, "http://127.0.0.1");
    if (url.searchParams.get("token") !== this.token) {
      response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      response.end("Forbidden");
      return;
    }
    if (url.pathname !== "/embed") {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      response.end("Not found");
      return;
    }
    const key = url.searchParams.get("key") ?? "";
    const html = this.documents.get(key);
    if (!key || html === undefined) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      response.end("Not found");
      return;
    }
    response.writeHead(200, EMBED_HEADERS);
    response.end(htmlEmbedDocument(html));
  }
}
