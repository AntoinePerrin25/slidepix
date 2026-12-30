import { postMessage } from "./vscode";

type Host = { origin: string; token: string };

let host: Host | undefined;
const listeners = new Set<() => void>();
const pending = new Map<string, () => void>();

export function setHtmlEmbedHost(origin: string, token: string): void {
  host = { origin, token };
  for (const listener of listeners) listener();
}

export function getHtmlEmbedHost(): Host | undefined {
  return host;
}

export function subscribeHtmlEmbedHost(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function ackHtmlEmbed(requestId: string): void {
  pending.get(requestId)?.();
  pending.delete(requestId);
}

export function publishHtmlEmbed(key: string, html: string): Promise<void> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      pending.delete(requestId);
      resolve();
    }, 2000);
    pending.set(requestId, () => {
      window.clearTimeout(timer);
      resolve();
    });
    postMessage({ type: "htmlEmbedContent", requestId, key, html });
  });
}

export function htmlEmbedUrl(key: string, revision: string): string | undefined {
  if (!host) return undefined;
  return `${host.origin}/embed?token=${encodeURIComponent(host.token)}&key=${encodeURIComponent(key)}&v=${encodeURIComponent(revision)}`;
}
