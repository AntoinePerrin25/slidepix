import type { HostToWebviewMessage, SelectionHighlight } from "@slidepix/core";

export interface SlidePixSettings {
  selectionHighlight: SelectionHighlight;
  manimExecutable: string;
  liveDisplayName: string;
  liveRelayMode: "default" | "custom" | "disabled";
  liveRelayUrls: string[];
  liveRequireApproval: boolean;
}

export interface IdeFiles {
  readFile(filePath: string): Promise<Uint8Array>;
  writeFile(filePath: string, bytes: Uint8Array): Promise<void>;
  deleteFile(filePath: string): Promise<void>;
  stat(filePath: string): Promise<{ size: number; directory: boolean } | undefined>;
  readDirectory(filePath: string): Promise<{ name: string; directory: boolean }[]>;
  createDirectory(filePath: string): Promise<void>;
}

export interface IdePick {
  id: string;
  label: string;
  description?: string;
}

/** Capabilities an editor host supplies. The deck session never imports an IDE SDK. */
export interface IdePort {
  settings(): Promise<SlidePixSettings>;
  writeSetting(key: "manim.executable", value: string): Promise<void>;
  log(level: "info" | "warn" | "error", message: string): void;
  appendLog(text: string): void;
  showLog(): void;
  message(level: "info" | "warn" | "error", text: string): void;
  confirm(message: string, detail: string | undefined, buttons: string[]): Promise<string | undefined>;
  input(options: { title: string; prompt: string; value?: string }): Promise<string | undefined>;
  quickPick(items: IdePick[], options: { title: string; placeholder?: string }): Promise<string | undefined>;
  openFile(options: { title?: string; filters?: Record<string, string[]>; defaultPath?: string }): Promise<string | undefined>;
  saveFile(options: { title?: string; filters?: Record<string, string[]>; defaultPath?: string }): Promise<string | undefined>;
  pickFolder(options: { title: string; openLabel?: string }): Promise<string | undefined>;
  withProgress<T>(options: { title: string; cancellable: boolean }, run: (report: (update: { message?: string; increment?: number }) => void, signal: AbortSignal) => Promise<T>): Promise<T>;
  clipboardWrite(text: string): Promise<void>;
  clipboardRead(): Promise<string>;
  openExternal(url: string): Promise<void>;
  openPath(filePath: string): Promise<void>;
  readText(key: string): Promise<string>;
  applyText(key: string, text: string, baseRevision: string): Promise<boolean>;
  saveDocument(key: string): Promise<boolean>;
  isDirty(key: string): boolean;
  linkedRoots(key: string): string[];
  deckPath(key: string): string;
  post(key: string, message: HostToWebviewMessage): void;
  assetUris(key: string): { uri: string; linkedUri: string };
  openPresenter(key: string, html: string): void;
  postPresenter(key: string, message: unknown): void;
  files: IdeFiles;
  watchFile(filePath: string, onChange: () => void): { dispose(): void };
}

export function selectionHighlightOf(value: string | undefined): SelectionHighlight {
  if (value === "outline" || value === "dim-others" || value === "blink" || value === "dim-and-blink") return value;
  return "dim-and-blink";
}
