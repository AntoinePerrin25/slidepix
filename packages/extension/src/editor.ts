import * as path from "node:path";
import * as vscode from "vscode";
import { parseDeckText, type Deck, type HostToWebviewMessage, type WebviewToHostMessage } from "@slidepix/core";
import { deckAssetDirectory } from "@slidepix/core/assets";
import { revisionForText, DeckSession, type IdeFiles, type IdePort, type SessionLive, type SlidePixSettings } from "@slidepix/host";
import { EditorResolveRecovery } from "./editor-recovery";

export const VIEW_TYPE = "slidepix.deckEditor";

export class SlidePixEditorProvider implements vscode.CustomTextEditorProvider {
  private readonly panels = new Map<string, Set<vscode.WebviewPanel>>();
  private readonly presenterPanels = new Map<string, vscode.WebviewPanel>();
  private activeKey?: string;
  private output?: vscode.OutputChannel;
  private readonly session: DeckSession;
  private readonly recovery = new EditorResolveRecovery<vscode.Tab>({
    isResolved: (key) => this.panels.has(key),
    hasDocument: (key) => vscode.workspace.textDocuments.some((document) => document.uri.toString() === key),
    reopen: (tab) => reopenUnsyncedEditor(tab),
    report: (error) => void vscode.window.showErrorMessage(`SlidePix could not reopen the deck: ${error instanceof Error ? error.message : String(error)}`)
  });

  constructor(private readonly context: vscode.ExtensionContext) {
    this.session = new DeckSession(this.port());
  }

  attachLive(live: SessionLive): void {
    this.session.live = live;
  }

  setCommands(commands: DeckSession["commands"]): void {
    this.session.commands = commands;
  }

  postTo(document: vscode.TextDocument, message: HostToWebviewMessage): void {
    this.session.ide.post(document.uri.toString(), message);
  }

  requestCapture(document: vscode.TextDocument, format: "pdf" | "png"): void {
    if (!this.panels.get(document.uri.toString())?.size) {
      void vscode.window.showErrorMessage("Open the deck in the SlidePix editor to export PDF or PNG.");
      return;
    }
    this.session.requestCapture(document.uri.toString(), format);
  }

  embedLinkedMedia(document: vscode.TextDocument, elementIds?: string[]): Promise<void> {
    return this.session.embedMedia(document.uri.toString(), elementIds);
  }

  embedBibliographyFile(document: vscode.TextDocument): Promise<void> {
    return this.session.embedBibliography(document.uri.toString());
  }

  locationOf(document: vscode.TextDocument): { deckPath: string; linkedRoots: string[] } {
    return this.session.locationOf(document.uri.toString());
  }

  showLog(): void {
    this.outputChannel().show(false);
    const version = String((this.context.extension.packageJSON as { version?: string }).version ?? "unknown");
    this.log(`SlidePix ${version} activated`);
  }

  log(message: string, level: "info" | "warn" | "error" = "info"): void {
    this.session.ide.log(level, message);
  }

  register(): vscode.Disposable {
    const provider = vscode.window.registerCustomEditorProvider(VIEW_TYPE, this, { supportsMultipleEditorsPerDocument: true, webviewOptions: { retainContextWhenHidden: true } });
    const changes = vscode.workspace.onDidChangeTextDocument((event) => { void this.session.documentChanged(event.document.uri.toString()); });
    const saves = vscode.workspace.onDidSaveTextDocument((document) => this.session.saved(document.uri.toString()));
    const tabs = vscode.window.tabGroups.onDidChangeTabs((event) => { for (const tab of [...event.opened, ...event.changed]) this.watchTab(tab); });
    const settings = vscode.workspace.onDidChangeConfiguration((event) => { if (event.affectsConfiguration("slidepix.selection.highlight")) void this.session.broadcastSettings(); });
    for (const group of vscode.window.tabGroups.all) for (const tab of group.tabs) this.watchTab(tab);
    return vscode.Disposable.from(provider, changes, saves, tabs, settings, this.recovery, { dispose: () => this.session.dispose() });
  }

  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    const key = document.uri.toString();
    this.activeKey = key;
    this.recovery.resolved(key);
    const set = this.panels.get(key) ?? new Set<vscode.WebviewPanel>();
    set.add(panel);
    this.panels.set(key, set);
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, "media"),
        vscode.Uri.file(deckAssetDirectory(this.session.locationOf(key).deckPath)),
        ...this.resourceRoots(document)
      ]
    };
    panel.webview.html = this.webviewHtml(panel.webview);
    this.log(`opened ${document.uri.fsPath}`);
    panel.onDidChangeViewState(() => { if (panel.active) this.activeKey = key; });
    panel.onDidDispose(() => {
      set.delete(panel);
      if (!set.size) {
        this.panels.delete(key);
        this.session.histories.delete(key);
        this.log(`closed ${key}`);
        void this.session.live?.panelClosed(key);
      }
    });
    panel.webview.onDidReceiveMessage((message: WebviewToHostMessage) => {
      void this.session.handle(key, message).catch((error: unknown) => {
        const text = error instanceof Error ? error.message : String(error);
        this.log(`webview message failed: ${text}`, "error");
        void vscode.window.showErrorMessage(`SlidePix: ${text}`);
      });
    });
  }

  currentDocument(): vscode.TextDocument | undefined {
    return this.activeKey ? this.document(this.activeKey) : undefined;
  }

  present(document: vscode.TextDocument, presenter = false): Promise<void> {
    return this.session.present(document.uri.toString(), presenter);
  }

  exportPptx(document: vscode.TextDocument, deck: Deck): Promise<unknown> {
    const located = this.locationOf(document);
    return this.session.exportPptx(deck, located.deckPath, located.linkedRoots);
  }

  exportWeb(document: vscode.TextDocument, deck: Deck): Promise<unknown> {
    const located = this.locationOf(document);
    return this.session.exportWeb(deck, located.deckPath, located.linkedRoots);
  }

  exportProject(document: vscode.TextDocument, deck: Deck): Promise<unknown> {
    const located = this.locationOf(document);
    return this.session.exportProject(deck, located.deckPath, located.linkedRoots);
  }

  private port(): IdePort {
    return {
      settings: async () => this.readSettings(),
      writeSetting: async (_key, value) => {
        const target = vscode.workspace.workspaceFolders?.length ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
        await vscode.workspace.getConfiguration("slidepix").update("manim.executable", value, target);
      },
      log: (level, message) => {
        const prefix = level === "error" ? "ERROR" : level === "warn" ? "WARN" : "INFO";
        this.outputChannel().appendLine(`${new Date().toISOString()} ${prefix} ${message}`);
        if (level === "error") this.outputChannel().show(false);
      },
      appendLog: (text) => this.outputChannel().append(text),
      showLog: () => this.outputChannel().show(false),
      message: (level, text) => {
        if (level === "error") void vscode.window.showErrorMessage(text);
        else if (level === "warn") void vscode.window.showWarningMessage(text);
        else void vscode.window.showInformationMessage(text);
      },
      confirm: async (message, detail, buttons) => vscode.window.showInformationMessage(message, { modal: true, detail }, ...buttons),
      input: (options) => Promise.resolve(vscode.window.showInputBox({ title: options.title, prompt: options.prompt, value: options.value, ignoreFocusOut: true })),
      quickPick: async (items, options) => {
        const picked = await vscode.window.showQuickPick(items.map((item) => ({ label: item.label, description: item.description, id: item.id })), { title: options.title, placeHolder: options.placeholder, matchOnDescription: true });
        return picked?.id;
      },
      openFile: async (options) => {
        const picked = await vscode.window.showOpenDialog({
          canSelectMany: false,
          canSelectFiles: true,
          canSelectFolders: false,
          title: options.title,
          filters: options.filters,
          defaultUri: options.defaultPath ? vscode.Uri.file(options.defaultPath) : undefined
        });
        return picked?.[0]?.fsPath;
      },
      saveFile: async (options) => {
        const picked = await vscode.window.showSaveDialog({ title: options.title, filters: options.filters, defaultUri: options.defaultPath ? vscode.Uri.file(options.defaultPath) : undefined });
        return picked?.fsPath;
      },
      pickFolder: async (options) => {
        const picked = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, title: options.title, openLabel: options.openLabel });
        return picked?.[0]?.fsPath;
      },
      withProgress: (options, run) => Promise.resolve(vscode.window.withProgress({ location: options.cancellable ? vscode.ProgressLocation.Notification : vscode.ProgressLocation.Window, title: options.title, cancellable: options.cancellable }, (progress, token) => {
        const controller = new AbortController();
        if (token.isCancellationRequested) controller.abort();
        token.onCancellationRequested(() => controller.abort());
        return run((update) => progress.report(update), controller.signal);
      })),
      clipboardWrite: (text) => Promise.resolve(vscode.env.clipboard.writeText(text)),
      clipboardRead: () => Promise.resolve(vscode.env.clipboard.readText()),
      openExternal: (url) => Promise.resolve(vscode.env.openExternal(vscode.Uri.parse(url))).then(() => undefined),
      openPath: async (filePath) => { await vscode.window.showTextDocument(vscode.Uri.file(filePath), { viewColumn: vscode.ViewColumn.Beside }); },
      readText: async (key) => this.document(key)?.getText() ?? "",
      applyText: async (key, text, baseRevision) => {
        const document = this.document(key);
        return document ? replaceDocument(document, text, baseRevision) : false;
      },
      saveDocument: async (key) => Boolean(await this.document(key)?.save()),
      isDirty: (key) => Boolean(this.document(key)?.isDirty),
      linkedRoots: (key) => workspaceRoots(this.document(key)),
      deckPath: (key) => this.document(key)?.uri.fsPath ?? key,
      post: (key, message) => {
        const panels = key === "*" ? [...this.panels.values()].flatMap((set) => [...set]) : [...(this.panels.get(key) ?? [])];
        for (const panel of panels) void panel.webview.postMessage(message);
      },
      assetUris: (key) => {
        const panel = [...(this.panels.get(key) ?? [])][0];
        const located = this.session.locationOf(key);
        if (!panel) return { uri: "", linkedUri: "" };
        return {
          uri: panel.webview.asWebviewUri(vscode.Uri.file(deckAssetDirectory(located.deckPath))).toString(),
          linkedUri: panel.webview.asWebviewUri(vscode.Uri.file(path.dirname(located.deckPath))).toString()
        };
      },
      openPresenter: (key, html) => {
        const current = this.presenterPanels.get(key);
        if (current) {
          current.webview.html = html;
          return;
        }
        const panel = vscode.window.createWebviewPanel("slidepix.presenter", "SlidePix Presenter", vscode.ViewColumn.Beside, { enableScripts: true, retainContextWhenHidden: true });
        this.presenterPanels.set(key, panel);
        panel.webview.html = html;
        panel.webview.onDidReceiveMessage((message: { command?: "next" | "previous" | "first" | "last" }) => {
          if (message.command) this.session.presenterCommand(key, message.command);
        });
        panel.onDidDispose(() => { if (this.presenterPanels.get(key) === panel) this.presenterPanels.delete(key); });
      },
      postPresenter: (key, message) => { void this.presenterPanels.get(key)?.webview.postMessage(message); },
      files: vscodeFiles(),
      watchFile: (filePath, onChange) => {
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.dirname(filePath)), path.basename(filePath)));
        const refresh = () => onChange();
        watcher.onDidChange(refresh);
        watcher.onDidCreate(refresh);
        return watcher;
      }
    };
  }

  private readSettings(): SlidePixSettings {
    const config = vscode.workspace.getConfiguration("slidepix");
    const highlight = config.get<string>("selection.highlight", "dim-and-blink");
    const relay = config.get<string>("live.relayMode", "default");
    return {
      selectionHighlight: highlight === "outline" || highlight === "dim-others" || highlight === "blink" || highlight === "dim-and-blink" ? highlight : "dim-and-blink",
      manimExecutable: config.get<string>("manim.executable", "") ?? "",
      liveDisplayName: config.get<string>("live.displayName", "") ?? "",
      liveRelayMode: relay === "custom" || relay === "disabled" ? relay : "default",
      liveRelayUrls: config.get<string[]>("live.relayUrls", []) ?? [],
      liveRequireApproval: config.get<boolean>("live.requireApproval", true) ?? true
    };
  }

  private document(key: string): vscode.TextDocument | undefined {
    return vscode.workspace.textDocuments.find((document) => document.uri.toString() === key);
  }

  private outputChannel(): vscode.OutputChannel {
    if (!this.output) {
      this.output = vscode.window.createOutputChannel("SlidePix", { log: true });
      this.context.subscriptions.push(this.output);
    }
    return this.output;
  }

  private watchTab(tab: vscode.Tab): void {
    if (!tab.isActive || !(tab.input instanceof vscode.TabInputCustom) || tab.input.viewType !== VIEW_TYPE || tab.input.uri.scheme !== "file") return;
    this.recovery.watch(tab.input.uri.toString(), tab);
  }

  private resourceRoots(document: vscode.TextDocument): vscode.Uri[] {
    const located = this.session.live?.locate(document.uri.toString());
    if (located) {
      const media = located.linkedRoots[0] ?? path.dirname(located.deckPath);
      return [vscode.Uri.file(path.dirname(located.deckPath)), vscode.Uri.file(media)];
    }
    const roots = vscode.workspace.workspaceFolders?.map((folder) => folder.uri).filter((uri) => uri.scheme === "file") ?? [];
    return roots.length ? roots : [vscode.Uri.file(path.dirname(document.uri.fsPath))];
  }

  private webviewHtml(webview: vscode.Webview): string {
    const nonce = crypto.randomUUID().replaceAll("-", "");
    const script = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "media", "webview.js"));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "media", "webview.css"));
    const media = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "media"));
    return `<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: blob:; media-src ${webview.cspSource} blob:; font-src ${webview.cspSource}; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; connect-src ${webview.cspSource} data: blob:;"><link rel="stylesheet" href="${style}"></head><body data-media="${media}"><script nonce="${nonce}" type="module" src="${script}"></script></body></html>`;
  }
}

export async function replaceDocument(document: vscode.TextDocument, text: string, baseRevision: string): Promise<boolean> {
  if (revisionForText(document.getText()) !== baseRevision) return false;
  const end = document.lineAt(Math.max(0, document.lineCount - 1)).range.end;
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(new vscode.Position(0, 0), end), text);
  return vscode.workspace.applyEdit(edit);
}

function vscodeFiles(): IdeFiles {
  return {
    async readFile(filePath) { return vscode.workspace.fs.readFile(vscode.Uri.file(filePath)); },
    async writeFile(filePath, bytes) {
      await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(filePath)));
      await vscode.workspace.fs.writeFile(vscode.Uri.file(filePath), bytes);
    },
    async deleteFile(filePath) { await vscode.workspace.fs.delete(vscode.Uri.file(filePath), { recursive: false, useTrash: false }); },
    async stat(filePath) {
      try {
        const info = await vscode.workspace.fs.stat(vscode.Uri.file(filePath));
        return { size: info.size, directory: Boolean(info.type & vscode.FileType.Directory) };
      } catch { return undefined; }
    },
    async readDirectory(filePath) {
      const entries = await vscode.workspace.fs.readDirectory(vscode.Uri.file(filePath));
      return entries.map(([name, type]) => ({ name, directory: Boolean(type & vscode.FileType.Directory) }));
    },
    async createDirectory(filePath) { await vscode.workspace.fs.createDirectory(vscode.Uri.file(filePath)); }
  };
}

function workspaceRoots(document: vscode.TextDocument | undefined): string[] {
  const folders = vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath).filter(Boolean) ?? [];
  if (folders.length) return folders;
  return document ? [path.dirname(document.uri.fsPath)] : [];
}

async function reopenUnsyncedEditor(tab: vscode.Tab): Promise<void> {
  if (!(tab.input instanceof vscode.TabInputCustom)) return;
  const { uri, viewType } = tab.input;
  const head = await vscode.workspace.fs.readFile(uri).then((bytes) => bytes.subarray(0, 3));
  const encoding = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? "utf8bom" : "utf8";
  await vscode.workspace.openTextDocument(uri, { encoding });
  const current = vscode.window.tabGroups.all.flatMap((group) => group.tabs).find((candidate) =>
    candidate.input instanceof vscode.TabInputCustom && candidate.input.viewType === viewType && candidate.input.uri.toString() === uri.toString() && candidate.group.viewColumn === tab.group.viewColumn);
  if (current) await vscode.window.tabGroups.close(current, true);
  await vscode.commands.executeCommand("vscode.openWith", uri, viewType, { viewColumn: tab.group.viewColumn, preserveFocus: false });
}
