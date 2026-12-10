import type { HostToWebviewMessage, WebviewToHostMessage } from "@slidepix/core";

export type LivePresence = Extract<WebviewToHostMessage, { type: "presence" }>;

/** Live collaboration as the deck session sees it. Editors adapt their documents to these keys. */
export interface SessionLive {
  locate(key: string): { deckPath: string; linkedRoots: string[] } | undefined;
  isGuest(key: string): boolean;
  canUseManim(key: string): boolean;
  start(key: string): Promise<void>;
  join(invite?: string): Promise<void>;
  copyInvite(key: string): Promise<void>;
  stop(key: string): Promise<void>;
  saveCopy(key: string): Promise<void>;
  saveOnHost(key: string): Promise<void>;
  importAsset(key: string, bytes: Uint8Array, name: string, mime: string): Promise<{ reference: string; storage: "embedded" } | { error: string }>;
  embedOnHost(key: string, elementIds?: string[]): Promise<boolean>;
  embedBibliographyOnHost(key: string): Promise<boolean>;
  presence(key: string, presence: LivePresence): void;
  ensureAssets(key: string): Promise<void>;
  announce(key: string): void;
  documentChanged(key: string): void;
  panelClosed(key: string): Promise<void>;
}

export type { HostToWebviewMessage };
