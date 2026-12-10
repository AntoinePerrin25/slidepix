import { createInterface } from "node:readline";
import { watch } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import * as path from "node:path";
import { createDeck, parseDeckText, serializeDeck, type HostToWebviewMessage, type WebviewToHostMessage } from "@slidepix/core";
import { moduleDirectory } from "./module-path.js";
import { EditorServer } from "./editor-server.js";
import { nodeFiles } from "./files.js";
import { jetbrainsSkillInstallations, skillSourceCandidates } from "./agent-skills.js";
import { attributesPatch, addManagedAttributes, DRIVER_NAME, hasManagedMarkers, installSharedMergeDriver, MANAGED_MARKER, ownsGitConfiguration, readOptionalText, removeManagedAttributes, sharedMergeDriverCommand } from "./git-driver.js";
import { findGitRoot, git, gitUnset, gitValue, resolveGitConflictAt } from "./git-resolve.js";
import type { IdePort, SlidePixSettings } from "./ide.js";
import { selectionHighlightOf } from "./ide.js";
import { LiveCoordinator, type LiveUi } from "./live/coordinator.js";
import { jetbrainsMcpTargets, mergeMcpTarget, slidepixMcpProcess } from "./mcp-config.js";
import { uniqueDeckFilename } from "./create-deck.js";
import { DeckSession } from "./session.js";

interface OpenDocument {
  key: string;
  path: string;
  text: string;
  dirty: boolean;
  linkedRoots: string[];
}

const settings: SlidePixSettings = {
  selectionHighlight: "dim-and-blink",
  manimExecutable: "",
  liveDisplayName: "",
  liveRelayMode: "default",
  liveRelayUrls: [],
  liveRequireApproval: true
};

const documents = new Map<string, OpenDocument>();
const files = nodeFiles();
let rpc!: Rpc;
let pages!: EditorServer;
let session!: DeckSession;

class Rpc {
  private next = 1;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private onCancel = new Map<number, () => void>();

  constructor(private readonly sendLine: (line: string) => void, private readonly handle: (method: string, params: unknown) => Promise<unknown>) {}

  call(method: string, params: unknown): Promise<unknown> {
    const id = this.next++;
    this.sendLine(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  listenCancel(progressId: number, cancel: () => void): void {
    this.onCancel.set(progressId, cancel);
  }

  forgetCancel(progressId: number): void {
    this.onCancel.delete(progressId);
  }

  async receive(line: string): Promise<void> {
    const message = JSON.parse(line) as { id?: number; method?: string; params?: unknown; result?: unknown; error?: string };
    if (message.method && message.id !== undefined && message.result === undefined && message.error === undefined) {
      if (message.method === "progressCancel") {
        const progressId = (message.params as { progressId?: number } | undefined)?.progressId;
        if (progressId !== undefined) this.onCancel.get(progressId)?.();
        this.sendLine(JSON.stringify({ id: message.id, result: {} }));
        return;
      }
      try {
        const result = await this.handle(message.method, message.params);
        this.sendLine(JSON.stringify({ id: message.id, result: result ?? {} }));
      } catch (error) {
        this.sendLine(JSON.stringify({ id: message.id, error: error instanceof Error ? error.message : String(error) }));
      }
      return;
    }
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (!pending) return;
      if (message.error) pending.reject(new Error(message.error));
      else pending.resolve(message.result);
    }
  }
}

function idePort(): IdePort {
  return {
    settings: async () => settings,
    writeSetting: async (key, value) => {
      if (key === "manim.executable") settings.manimExecutable = value;
      await rpc.call("writeSetting", { key, value });
    },
    log: (level, message) => { void rpc.call("log", { level, message }); },
    appendLog: (text) => { void rpc.call("log", { level: "info", message: text }); },
    showLog: () => { void rpc.call("showLog", {}); },
    message: (level, text) => { void rpc.call("message", { level, text }); },
    confirm: async (message, detail, buttons) => String((await rpc.call("confirm", { message, detail, buttons }) as { choice?: string }).choice ?? "") || undefined,
    input: async (options) => {
      const result = await rpc.call("input", options) as { text?: string };
      return result.text;
    },
    quickPick: async (items, options) => {
      const result = await rpc.call("quickPick", { items, ...options }) as { id?: string };
      return result.id;
    },
    openFile: async (options) => ((await rpc.call("openFile", options)) as { path?: string }).path,
    saveFile: async (options) => ((await rpc.call("saveFile", options)) as { path?: string }).path,
    pickFolder: async (options) => ((await rpc.call("pickFolder", options)) as { path?: string }).path,
    withProgress: async (options, run) => {
      const progressId = Date.now();
      await rpc.call("progressStart", { progressId, ...options });
      const controller = new AbortController();
      rpc.listenCancel(progressId, () => controller.abort());
      try {
        return await run((update) => { void rpc.call("progressReport", { progressId, ...update }); }, controller.signal);
      } finally {
        rpc.forgetCancel(progressId);
        await rpc.call("progressEnd", { progressId });
      }
    },
    clipboardWrite: async (text) => { await rpc.call("clipboardWrite", { text }); },
    clipboardRead: async () => String((await rpc.call("clipboardRead", {}) as { text?: string }).text ?? ""),
    openExternal: async (url) => { await rpc.call("openExternal", { url }); },
    openPath: async (filePath) => { await rpc.call("openPath", { path: filePath }); },
    readText: async (key) => {
      const result = await rpc.call("readText", { key }) as { text: string; dirty?: boolean };
      const document = documents.get(key);
      if (document) {
        document.text = result.text;
        document.dirty = Boolean(result.dirty);
      }
      return result.text;
    },
    applyText: async (key, text, baseRevision) => {
      const result = await rpc.call("applyText", { key, text, baseRevision }) as { applied: boolean; text: string };
      const document = documents.get(key);
      if (document) {
        document.text = result.text;
        document.dirty = true;
      }
      return result.applied;
    },
    saveDocument: async (key) => Boolean((await rpc.call("save", { key }) as { ok?: boolean }).ok),
    isDirty: (key) => documents.get(key)?.dirty ?? false,
    linkedRoots: (key) => documents.get(key)?.linkedRoots ?? [],
    deckPath: (key) => documents.get(key)?.path ?? key,
    post: (key, message) => {
      const keys = key === "*" ? pages.entries().map((page) => page.key) : [key];
      for (const target of keys) pages.send(target, message);
    },
    assetUris: (key) => {
      const page = pages.entries().find((item) => item.key === key);
      return page ? pages.assetUris(page) : { uri: "", linkedUri: "" };
    },
    openPresenter: (key, html) => {
      pages.setPresenterHtml(key, html);
      const page = pages.entries().find((item) => item.key === key);
      if (page) void rpc.call("openPresenter", { key, url: pages.presenterUrl(page) });
    },
    postPresenter: (key, message) => { pages.send(key, message as { type: string }); },
    files,
    watchFile: (filePath, onChange) => {
      const watcher = watch(filePath, () => onChange());
      return { dispose: () => watcher.close() };
    }
  };
}

function liveUi(): LiveUi {
  return {
    storageDir: path.join(homedir(), ".slidepix"),
    displayName: () => settings.liveDisplayName,
    relay: () => ({ mode: settings.liveRelayMode, urls: settings.liveRelayUrls }),
    requireApproval: () => settings.liveRequireApproval,
    text: (key) => documents.get(key)?.text ?? "",
    applyText: (key, text, baseRevision) => session.ide.applyText(key, text, baseRevision),
    save: (key) => session.ide.saveDocument(key),
    post: (key, message) => session.ide.post(key, message),
    linkedRoots: (key) => session.ide.linkedRoots(key),
    deckPath: (key) => session.ide.deckPath(key),
    isFile: (key) => Boolean(documents.get(key)?.path),
    log: (message) => session.ide.log("info", message),
    message: (level, text) => session.ide.message(level, text),
    confirm: (message, buttons) => session.ide.confirm(message, undefined, buttons),
    input: (options) => session.ide.input(options),
    pickFolder: (options) => session.ide.pickFolder(options),
    clipboardWrite: (text) => session.ide.clipboardWrite(text),
    clipboardRead: () => session.ide.clipboardRead(),
    withProgress: (title, run) => session.ide.withProgress({ title, cancellable: false }, () => run()),
    openGuest: async (sessionId, relativePath, workspace, text) => {
      const result = await rpc.call("openGuest", { sessionId, relativePath, workspace, text }) as { key: string };
      documents.set(result.key, { key: result.key, path: path.join(workspace, relativePath), text, dirty: false, linkedRoots: [workspace] });
      const page = pages.open(result.key, path.join(workspace, relativePath), [workspace]);
      await rpc.call("guestReady", { key: result.key, url: pages.editorUrl(page) });
      return result.key;
    },
    mountGuest: () => undefined,
    unmountGuest: () => undefined,
    hasOtherEditors: async (key) => Boolean((await rpc.call("hasOtherEditors", { key }) as { open?: boolean }).open),
    status: (text) => { void rpc.call("status", { text }); },
    embedMedia: (key, elementIds) => session.embedMedia(key, elementIds),
    embedBibliography: (key) => session.embedBibliography(key)
  };
}

async function onEditorMessage(key: string, message: WebviewToHostMessage | { command: "next" | "previous" | "first" | "last" }): Promise<void> {
  if ("version" in message) await session.handle(key, message);
  else session.presenterCommand(key, message.command);
}

async function handle(method: string, params: unknown): Promise<unknown> {
  const body = (params ?? {}) as Record<string, unknown>;
  if (method === "open") return openDocument(body);
  if (method === "updateText") return updateText(body);
  if (method === "settings") return updateSettings(body);
  if (method === "close") {
    const key = String(body.key ?? "");
    await session.live?.panelClosed(key);
    pages.close(key);
    documents.delete(key);
    return {};
  }
  if (method === "command") return runCommand(String(body.name ?? ""), body.key ? String(body.key) : undefined);
  if (method === "shutdown") {
    session.dispose();
    pages.dispose();
    process.exit(0);
  }
  throw new Error(`Unknown engine method ${method}`);
}

async function openDocument(body: Record<string, unknown>): Promise<{ editorUrl: string }> {
  const key = String(body.key);
  const deckPath = String(body.path);
  const document: OpenDocument = {
    key,
    path: deckPath,
    text: String(body.text ?? ""),
    dirty: Boolean(body.dirty),
    linkedRoots: Array.isArray(body.linkedRoots) ? body.linkedRoots.map(String) : [path.dirname(deckPath)]
  };
  documents.set(key, document);
  if (body.settings && typeof body.settings === "object") Object.assign(settings, normalizeSettings(body.settings as Record<string, unknown>));
  const page = pages.open(key, deckPath, document.linkedRoots);
  return { editorUrl: pages.editorUrl(page) };
}

async function updateText(body: Record<string, unknown>): Promise<unknown> {
  const key = String(body.key);
  const document = documents.get(key);
  if (!document) return {};
  document.text = String(body.text ?? "");
  document.dirty = Boolean(body.dirty);
  await session.documentChanged(key);
  return {};
}

function updateSettings(body: Record<string, unknown>): unknown {
  Object.assign(settings, normalizeSettings(body));
  void session.broadcastSettings();
  return {};
}

function normalizeSettings(body: Record<string, unknown>): Partial<SlidePixSettings> {
  const relay = body.liveRelayMode ?? body["live.relayMode"];
  return {
    selectionHighlight: selectionHighlightOf(String(body.selectionHighlight ?? body["selection.highlight"] ?? settings.selectionHighlight)),
    manimExecutable: String(body.manimExecutable ?? body["manim.executable"] ?? settings.manimExecutable),
    liveDisplayName: String(body.liveDisplayName ?? body["live.displayName"] ?? settings.liveDisplayName),
    liveRelayMode: relay === "custom" || relay === "disabled" || relay === "default" ? relay : settings.liveRelayMode,
    liveRelayUrls: Array.isArray(body.liveRelayUrls) ? body.liveRelayUrls.map(String) : settings.liveRelayUrls,
    liveRequireApproval: typeof body.liveRequireApproval === "boolean" ? body.liveRequireApproval : settings.liveRequireApproval
  };
}

async function runCommand(name: string, key?: string): Promise<unknown> {
  if (name === "showLog") session.ide.showLog();
  else if (name === "createDeck") await createDeckFile(key);
  else if (name === "joinLive") await session.live?.join();
  else if (!key || !documents.has(key)) return { error: "Open a SlidePix deck first." };
  else if (name === "exportPdf" || name === "exportPng") session.requestCapture(key, name === "exportPdf" ? "pdf" : "png");
  else if (name === "exportPptx" || name === "exportWeb" || name === "exportProject") await exportCurrent(key, name);
  else if (name === "present") await session.present(key, false);
  else if (name === "presenter") await session.present(key, true);
  else if (name === "configureMcp") await configureJetbrainsMcp();
  else if (name === "configureGit") await configureGit(key);
  else if (name === "removeGit") await removeGit(key);
  else if (name === "resolveGitConflict") await resolveGit(key);
  else if (name === "startLive") await session.live?.start(key);
  else if (name === "copyLiveInvite") await session.live?.copyInvite(key);
  else if (name === "stopLive") await session.live?.stop(key);
  else if (name === "saveLiveCopy") await session.live?.saveCopy(key);
  return {};
}

async function exportCurrent(key: string, name: string): Promise<void> {
  const text = await session.ide.readText(key);
  const parsed = parseDeckText(text);
  if (!parsed.ok) return void session.ide.message("error", parsed.message);
  const located = session.locationOf(key);
  if (name === "exportPptx") await session.exportPptx(parsed.deck, located.deckPath, located.linkedRoots);
  if (name === "exportWeb") await session.exportWeb(parsed.deck, located.deckPath, located.linkedRoots);
  if (name === "exportProject") await session.exportProject(parsed.deck, located.deckPath, located.linkedRoots);
}

async function createDeckFile(target: string | undefined): Promise<void> {
  const directory = target ? await directoryFor(target) : homedir();
  const names = (await files.readDirectory(directory).catch(() => [])).map((entry) => entry.name);
  const destination = path.join(directory, uniqueDeckFilename(names));
  await files.writeFile(destination, new TextEncoder().encode(serializeDeck(createDeck())));
  await session.ide.openPath(destination);
}

async function directoryFor(target: string): Promise<string> {
  const info = await files.stat(target);
  if (info?.directory) return target;
  return path.dirname(target);
}

async function configureJetbrainsMcp(): Promise<void> {
  const nodePath = process.env.SLIDEPIX_NODE || process.execPath;
  const serverPath = process.env.SLIDEPIX_MCP || path.join(moduleDirectory(), "mcp.cjs");
  const server = slidepixMcpProcess(nodePath, serverPath);
  const choice = await session.ide.confirm("Add the SlidePix MCP server for Junie and install the agent skills? Existing SlidePix skills in the Junie folder are replaced.", undefined, ["Add", "Cancel"]);
  if (choice !== "Add") return;
  for (const target of jetbrainsMcpTargets(homedir())) {
    const merged = mergeMcpTarget(await readOptional(target.filePath), target, server);
    await mkdir(path.dirname(target.filePath), { recursive: true });
    await writeFile(target.filePath, merged, "utf8");
  }
  const source = await skillRoot();
  for (const skill of jetbrainsSkillInstallations(homedir())) {
    await rm(skill.destination, { recursive: true, force: true });
    await mkdir(skill.destination, { recursive: true });
    await cp(path.join(source, skill.name), skill.destination, { recursive: true });
  }
  session.ide.message("info", "SlidePix MCP and agent skills were installed for Junie. Start a new chat to use them.");
}

async function skillRoot(): Promise<string> {
  for (const candidate of skillSourceCandidates(process.env.SLIDEPIX_ROOT || moduleDirectory())) {
    try {
      await readFile(path.join(candidate, "slidepix-pres", "SKILL.md"));
      return candidate;
    } catch { /* try the next copy */ }
  }
  throw new Error("SlidePix agent skills were not found.");
}

async function configureGit(key: string): Promise<void> {
  const deckPath = session.ide.deckPath(key);
  const root = await findGitRoot(deckPath);
  if (!root) return void session.ide.message("error", "The active SlidePix deck is not inside a Git repository, or Git is unavailable.");
  const source = process.env.SLIDEPIX_MERGE_DRIVER || path.join(moduleDirectory(), "merge-driver.cjs");
  const driver = sharedMergeDriverCommand();
  const attributesPath = path.join(root, ".gitattributes");
  const current = await readOptionalText(attributesPath);
  const choice = await session.ide.confirm("Configure reliable SlidePix Git merging for this repository?", attributesPatch(current), ["Configure"]);
  if (choice !== "Configure") return;
  await installSharedMergeDriver(source);
  await writeFile(attributesPath, addManagedAttributes(current), "utf8");
  await git(root, ["config", "--local", "merge.slidepix.name", DRIVER_NAME]);
  await git(root, ["config", "--local", "merge.slidepix.driver", driver]);
  await git(root, ["config", "--local", MANAGED_MARKER, "true"]);
  session.ide.message("info", "SlidePix Git collaboration is configured for this repository.");
}

async function removeGit(key: string): Promise<void> {
  const deckPath = session.ide.deckPath(key);
  const root = await findGitRoot(deckPath);
  if (!root) return void session.ide.message("error", "The active SlidePix deck is not inside a Git repository, or Git is unavailable.");
  const expected = sharedMergeDriverCommand();
  const configuredName = await gitValue(root, "merge.slidepix.name");
  const configuredDriver = await gitValue(root, "merge.slidepix.driver");
  const marker = await gitValue(root, MANAGED_MARKER);
  const choice = await session.ide.confirm("Remove SlidePix Git collaboration from this repository?", `Repository: ${root}`, ["Remove"]);
  if (choice !== "Remove") return;
  const attributesPath = path.join(root, ".gitattributes");
  const current = await readOptionalText(attributesPath);
  const next = removeManagedAttributes(current);
  if (next !== current) await writeFile(attributesPath, next, "utf8");
  else if (hasManagedMarkers(current)) session.ide.message("warn", "The SlidePix .gitattributes block was customized or incomplete, so it was preserved for manual review.");
  if (ownsGitConfiguration(marker, configuredName, configuredDriver, expected)) {
    await gitUnset(root, "merge.slidepix.name");
    await gitUnset(root, "merge.slidepix.driver");
    await gitUnset(root, MANAGED_MARKER);
    session.ide.message("info", "SlidePix Git collaboration was removed from this repository.");
  } else session.ide.message("warn", "The .gitattributes block was removed, but customized Git merge settings were preserved.");
}

async function resolveGit(key: string): Promise<void> {
  await resolveGitConflictAt(session.ide.deckPath(key), {
    warn: (message) => session.ide.message("warn", message),
    error: (message) => session.ide.message("error", message),
    info: (message) => session.ide.message("info", message),
    pick: async (title, placeholder, items) => {
      const id = await session.ide.quickPick(items.map((item) => ({ id: item.id, label: item.label, description: item.description })), { title, placeholder });
      return id === "ours" || id === "theirs" || id === "base" ? id : undefined;
    },
    confirm: async (message, button) => (await session.ide.confirm(message, undefined, [button])) === button,
    text: () => documents.get(key)?.text ?? "",
    apply: (text, baseRevision) => session.ide.applyText(key, text, baseRevision),
    save: () => session.ide.saveDocument(key)
  });
}

async function readOptional(filePath: string): Promise<string | undefined> {
  try { return await readFile(filePath, "utf8"); } catch { return undefined; }
}

async function main(): Promise<void> {
  const mediaDir = process.env.SLIDEPIX_MEDIA || path.join(moduleDirectory(), "media");
  pages = new EditorServer(mediaDir, (key, message) => { void onEditorMessage(key, message); });
  await pages.start();
  const port = idePort();
  session = new DeckSession(port);
  session.live = new LiveCoordinator(liveUi());
  session.commands = {
    configureMcp: configureJetbrainsMcp,
    resolveGitConflict: resolveGit,
    openTextEditor: async (key) => session.ide.openPath(session.ide.deckPath(key))
  };
  rpc = new Rpc((line) => process.stdout.write(`${line}\n`), handle);
  const input = createInterface({ input: process.stdin });
  input.on("line", (line) => { void rpc.receive(line).catch((error: unknown) => process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)); });
  process.stdout.write(`${JSON.stringify({ ready: true })}\n`);
}

void main();

export type { HostToWebviewMessage };
