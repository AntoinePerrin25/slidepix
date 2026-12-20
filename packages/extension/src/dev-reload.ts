import { statSync, watch, type FSWatcher } from "node:fs";
import * as path from "node:path";

export interface DevReloadOptions {
  enabled: boolean;
  extensionDir: string;
  onWebviewChange: () => void;
  onExtensionChange: () => void;
  log?: (message: string) => void;
  webviewDebounceMs?: number;
  extensionDebounceMs?: number;
}

export interface DisposableLike {
  dispose(): void;
}

const WEBVIEW_FILES = new Set(["webview.js", "webview.css"]);

function fileStat(filePath: string): { size: number; mtimeMs: number } | undefined {
  try {
    const stat = statSync(filePath);
    return { size: stat.size, mtimeMs: stat.mtimeMs };
  } catch {
    return undefined;
  }
}

export function startDevWatchers(options: DevReloadOptions): DisposableLike {
  if (!options.enabled) return { dispose() {} };

  const webviewDebounceMs = options.webviewDebounceMs ?? 150;
  const extensionDebounceMs = options.extensionDebounceMs ?? 250;
  const distDir = path.join(options.extensionDir, "dist");
  const mediaDir = path.join(options.extensionDir, "media");
  const extensionBundle = path.join(distDir, "extension.cjs");
  const webviewBundle = path.join(mediaDir, "webview.js");

  let lastExtensionMtime = fileStat(extensionBundle)?.mtimeMs ?? 0;
  let lastWebviewMtime = fileStat(webviewBundle)?.mtimeMs ?? 0;
  let webviewTimer: ReturnType<typeof setTimeout> | undefined;
  let extensionTimer: ReturnType<typeof setTimeout> | undefined;
  let reloadingExtension = false;
  let disposed = false;

  const watchers: FSWatcher[] = [];

  try {
    const mediaWatcher = watch(mediaDir, (_event, filename) => {
      if (disposed || reloadingExtension) return;
      if (filename && !WEBVIEW_FILES.has(String(filename))) return;
      if (webviewTimer) clearTimeout(webviewTimer);
      webviewTimer = setTimeout(() => {
        webviewTimer = undefined;
        if (disposed || reloadingExtension) return;
        const stat = fileStat(webviewBundle);
        if (!stat || stat.size === 0) return;
        if (stat.mtimeMs <= lastWebviewMtime && filename === "webview.js") return;
        lastWebviewMtime = Math.max(lastWebviewMtime, stat.mtimeMs);
        options.log?.("dev reload: webview bundle changed, refreshing open editors");
        options.onWebviewChange();
      }, webviewDebounceMs);
    });
    mediaWatcher.on("error", (error) => {
      options.log?.(`dev reload: media watcher error: ${error.message}`);
    });
    watchers.push(mediaWatcher);
  } catch (error) {
    options.log?.(`dev reload: could not watch ${mediaDir}: ${error instanceof Error ? error.message : String(error)}`);
  }

  try {
    const distWatcher = watch(distDir, (_event, filename) => {
      if (disposed || reloadingExtension) return;
      if (filename && String(filename) !== "extension.cjs") return;
      if (extensionTimer) clearTimeout(extensionTimer);
      extensionTimer = setTimeout(() => {
        extensionTimer = undefined;
        if (disposed || reloadingExtension) return;
        const stat = fileStat(extensionBundle);
        if (!stat || stat.size === 0 || stat.mtimeMs <= lastExtensionMtime) return;
        lastExtensionMtime = stat.mtimeMs;
        reloadingExtension = true;
        options.log?.("dev reload: dist/extension.cjs changed, reloading window");
        options.onExtensionChange();
      }, extensionDebounceMs);
    });
    distWatcher.on("error", (error) => {
      options.log?.(`dev reload: dist watcher error: ${error.message}`);
    });
    watchers.push(distWatcher);
  } catch (error) {
    options.log?.(`dev reload: could not watch ${distDir}: ${error instanceof Error ? error.message : String(error)}`);
  }

  return {
    dispose() {
      disposed = true;
      if (webviewTimer) clearTimeout(webviewTimer);
      if (extensionTimer) clearTimeout(extensionTimer);
      for (const watcher of watchers) watcher.close();
    }
  };
}
