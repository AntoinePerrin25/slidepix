import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startDevWatchers } from "./dev-reload";

const tempDirs: string[] = [];

function createFixture(): { dir: string; mediaDir: string; distDir: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), "slidepix-dev-reload-"));
  const mediaDir = path.join(dir, "media");
  const distDir = path.join(dir, "dist");
  mkdirSync(mediaDir, { recursive: true });
  mkdirSync(distDir, { recursive: true });
  writeFileSync(path.join(mediaDir, "webview.js"), "console.log('v1');", "utf8");
  writeFileSync(path.join(mediaDir, "webview.css"), "body{}", "utf8");
  writeFileSync(path.join(distDir, "extension.cjs"), "module.exports = {};", "utf8");
  tempDirs.push(dir);
  return { dir, mediaDir, distDir };
}

function writeUpdated(filePath: string, content: string, futureSeconds: number): void {
  writeFileSync(filePath, content, "utf8");
  const future = new Date(Date.now() + futureSeconds * 1000);
  utimesSync(filePath, future, future);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("startDevWatchers", () => {
  it("does nothing when disabled", async () => {
    const { dir, mediaDir, distDir } = createFixture();
    const onWebviewChange = vi.fn();
    const onExtensionChange = vi.fn();

    const watcher = startDevWatchers({
      enabled: false,
      extensionDir: dir,
      onWebviewChange,
      onExtensionChange,
      webviewDebounceMs: 20,
      extensionDebounceMs: 20
    });

    writeUpdated(path.join(mediaDir, "webview.js"), "console.log('v2');", 5);
    writeUpdated(path.join(distDir, "extension.cjs"), "module.exports = { v: 2 };", 5);
    await new Promise((resolve) => setTimeout(resolve, 100));
    watcher.dispose();

    expect(onWebviewChange).not.toHaveBeenCalled();
    expect(onExtensionChange).not.toHaveBeenCalled();
  });

  it("refreshes webviews when webview.js changes", async () => {
    const { dir, mediaDir } = createFixture();
    const onWebviewChange = vi.fn();
    const onExtensionChange = vi.fn();

    const watcher = startDevWatchers({
      enabled: true,
      extensionDir: dir,
      onWebviewChange,
      onExtensionChange,
      webviewDebounceMs: 20,
      extensionDebounceMs: 20
    });

    writeUpdated(path.join(mediaDir, "webview.js"), "console.log('v2');", 5);
    await new Promise((resolve) => setTimeout(resolve, 150));
    watcher.dispose();

    expect(onWebviewChange).toHaveBeenCalledTimes(1);
    expect(onExtensionChange).not.toHaveBeenCalled();
  });

  it("reloads extension host once when dist/extension.cjs changes", async () => {
    const { dir, distDir } = createFixture();
    const onWebviewChange = vi.fn();
    const onExtensionChange = vi.fn();

    const watcher = startDevWatchers({
      enabled: true,
      extensionDir: dir,
      onWebviewChange,
      onExtensionChange,
      webviewDebounceMs: 20,
      extensionDebounceMs: 20
    });

    writeUpdated(path.join(distDir, "extension.cjs"), "module.exports = { v: 2 };", 5);
    await new Promise((resolve) => setTimeout(resolve, 100));
    writeUpdated(path.join(distDir, "extension.cjs"), "module.exports = { v: 3 };", 10);
    await new Promise((resolve) => setTimeout(resolve, 100));
    watcher.dispose();

    expect(onExtensionChange).toHaveBeenCalledTimes(1);
  });

  it("ignores empty bundle writes", async () => {
    const { dir, mediaDir, distDir } = createFixture();
    const onWebviewChange = vi.fn();
    const onExtensionChange = vi.fn();

    const watcher = startDevWatchers({
      enabled: true,
      extensionDir: dir,
      onWebviewChange,
      onExtensionChange,
      webviewDebounceMs: 20,
      extensionDebounceMs: 20
    });

    writeUpdated(path.join(mediaDir, "webview.js"), "", 5);
    writeUpdated(path.join(distDir, "extension.cjs"), "", 5);
    await new Promise((resolve) => setTimeout(resolve, 120));
    watcher.dispose();

    expect(onWebviewChange).not.toHaveBeenCalled();
    expect(onExtensionChange).not.toHaveBeenCalled();
  });
});
