import { describe, expect, it } from "vitest";
import { HTML_EMBED_SANDBOX, htmlEmbedDocument, youtubeEmbedSrc } from "./html-embed.js";

describe("html embed document", () => {
  it("sandboxes script without same-origin access and keeps the source inside the wrapper", () => {
    expect(HTML_EMBED_SANDBOX).toContain("allow-scripts");
    expect(HTML_EMBED_SANDBOX).not.toContain("allow-same-origin");
    const document = htmlEmbedDocument(`<button onclick="this.textContent='ok'">Go</button><script>parent.document.body.dataset.pwned='1'</script>`);
    expect(document).toContain("connect-src 'none'");
    expect(document).toContain("script-src 'unsafe-inline'");
    expect(document).toContain("<button onclick=\"this.textContent='ok'\">Go</button>");
    expect(document).toContain("parent.document.body.dataset.pwned");
  });

  it("accepts a single YouTube iframe and rejects other hosts", () => {
    expect(youtubeEmbedSrc(`<iframe width="560" height="315" src="https://www.youtube.com/embed/c-xaaEiyxA4?si=Y8FVUZEPqfOYPx-9" title="YouTube video player" frameborder="0" allowfullscreen></iframe>`)).toBe("https://www.youtube.com/embed/c-xaaEiyxA4");
    expect(youtubeEmbedSrc(`<iframe src="https://evil.example/embed/c-xaaEiyxA4"></iframe>`)).toBeUndefined();
    expect(youtubeEmbedSrc(`<p>Watch</p><iframe src="https://www.youtube.com/embed/c-xaaEiyxA4"></iframe>`)).toBeUndefined();
  });
});
