import { describe, expect, it } from "vitest";
import { HtmlEmbedHost } from "./html-embed-host";

describe("HtmlEmbedHost", () => {
  it("binds loopback, requires the token, and serves a sandboxed document", async () => {
    const host = new HtmlEmbedHost();
    await host.start();
    try {
      const listening = (host as unknown as { server: { address(): { address: string } | null } }).server.address();
      expect(listening?.address).toBe("127.0.0.1");
      host.set("slide:embed", "<button onclick=\"this.textContent='ok'\">Go</button>");

      const forbidden = await fetch(`${host.origin()}/embed?token=wrong&key=slide:embed`);
      expect(forbidden.status).toBe(403);

      const missing = await fetch(`${host.origin()}/embed?token=${encodeURIComponent(host.token)}&key=missing`);
      expect(missing.status).toBe(404);

      const response = await fetch(`${host.origin()}/embed?token=${encodeURIComponent(host.token)}&key=${encodeURIComponent("slide:embed")}`);
      const body = await response.text();
      expect(response.status).toBe(200);
      expect(response.headers.get("content-security-policy")).toContain("sandbox allow-scripts allow-forms");
      expect(response.headers.get("content-security-policy")).toContain("connect-src 'none'");
      expect(response.headers.get("content-security-policy")).not.toContain("allow-same-origin");
      expect(body).toContain("<button onclick=\"this.textContent='ok'\">Go</button>");
      expect(body).toContain("script-src 'unsafe-inline'");
    } finally {
      host.dispose();
    }
  });
});
