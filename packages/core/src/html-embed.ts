/** Sandbox flags for HTML embeds. `allow-same-origin` is omitted so embed script cannot reach the parent. */
export const HTML_EMBED_SANDBOX = "allow-scripts allow-forms";

export const HTML_EMBED_MAX = 200_000;

export const HTML_EMBED_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

/** Wraps untrusted embed markup in a document whose CSP cannot talk to the parent or the network. */
export function htmlEmbedDocument(source: string): string {
  const body = source.length > HTML_EMBED_MAX ? source.slice(0, HTML_EMBED_MAX) : source;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${HTML_EMBED_CSP}"><style>html,body{margin:0;min-height:100%;}</style></head><body>${body}</body></html>`;
}
