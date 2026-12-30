/** Sandbox flags for HTML embeds. `allow-same-origin` is omitted so embed script cannot reach the parent. */
export const HTML_EMBED_SANDBOX = "allow-scripts allow-forms";

/** YouTube is a cross-origin player, so this frame may keep the YouTube origin. */
export const YOUTUBE_EMBED_SANDBOX = "allow-scripts allow-same-origin allow-presentation allow-popups";
export const YOUTUBE_FRAME_SRC = "https://www.youtube.com https://youtube.com https://www.youtube-nocookie.com https://youtube-nocookie.com";
export const YOUTUBE_EMBED_ALLOW = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";

export const HTML_EMBED_MAX = 200_000;

export const HTML_EMBED_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

/** Wraps untrusted embed markup in a document whose CSP cannot talk to the parent or the network. */
export function htmlEmbedDocument(source: string): string {
  const body = source.length > HTML_EMBED_MAX ? source.slice(0, HTML_EMBED_MAX) : source;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${HTML_EMBED_CSP}"><style>html,body{margin:0;min-height:100%;}</style></head><body>${body}</body></html>`;
}

/** Returns a canonical YouTube embed URL when the markup is a single YouTube iframe. */
export function youtubeEmbedSrc(html: string): string | undefined {
  const iframe = html.trim().match(/^<iframe\b([^>]*)\/?>(?:\s*<\/iframe>)?$/i);
  if (!iframe) return undefined;
  const src = iframe[1]?.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const raw = src?.[1] ?? src?.[2] ?? src?.[3];
  if (!raw) return undefined;
  const id = youtubeVideoId(raw);
  return id ? `https://www.youtube.com/embed/${id}` : undefined;
}

function youtubeVideoId(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return undefined;
    const host = url.hostname.replace(/^www\./, "");
    if (host === "youtu.be") return youtubeId(url.pathname.slice(1));
    if (host !== "youtube.com" && host !== "m.youtube.com" && host !== "youtube-nocookie.com") return undefined;
    if (url.pathname.startsWith("/embed/")) return youtubeId(url.pathname.slice("/embed/".length).split("/")[0] ?? "");
    return youtubeId(url.searchParams.get("v") ?? "");
  } catch {
    return undefined;
  }
}

function youtubeId(value: string): string | undefined {
  return /^[A-Za-z0-9_-]{11}$/.test(value) ? value : undefined;
}
