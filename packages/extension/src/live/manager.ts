import * as path from "node:path";
import * as vscode from "vscode";
import type { HostToWebviewMessage } from "@slidepix/core";
import { LiveCoordinator, type LiveUi, type RelayConfig } from "@slidepix/host";
import { replaceDocument, SlidePixEditorProvider, VIEW_TYPE } from "../editor";
import { LiveFileSystemProvider, liveDocumentUri } from "./live-fs";

export class LiveCollaboration {
  readonly coordinator: LiveCoordinator;
  private readonly files = new LiveFileSystemProvider();
  private readonly statusBar: vscode.StatusBarItem;

  constructor(private readonly context: vscode.ExtensionContext, private readonly editor: SlidePixEditorProvider) {
    this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
    this.coordinator = new LiveCoordinator(this.ui());
  }

  register(): vscode.Disposable {
    return vscode.Disposable.from(
      vscode.workspace.registerFileSystemProvider("slidepix-live", this.files, { isCaseSensitive: true }),
      vscode.window.registerUriHandler({ handleUri: (uri) => { void this.coordinator.join(uri.query ? new URLSearchParams(uri.query).get("invite") ?? undefined : undefined); } }),
      this.statusBar,
      { dispose: () => { void this.coordinator.stop(); } }
    );
  }

  private ui(): LiveUi {
    return {
      storageDir: this.context.globalStorageUri.fsPath,
      displayName: () => vscode.workspace.getConfiguration("slidepix").get<string>("live.displayName", "") ?? "",
      relay: () => relayConfig(),
      requireApproval: () => vscode.workspace.getConfiguration("slidepix").get<boolean>("live.requireApproval", true) ?? true,
      text: (key) => this.document(key)?.getText() ?? "",
      applyText: async (key, text, baseRevision) => {
        const document = this.document(key);
        return document ? replaceDocument(document, text, baseRevision) : false;
      },
      save: async (key) => Boolean(await this.document(key)?.save()),
      post: (key, message) => {
        const document = this.document(key);
        if (document) this.editor.postTo(document, message);
      },
      linkedRoots: (key) => {
        const document = this.document(key);
        const folders = vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath).filter(Boolean) ?? [];
        return folders.length ? folders : document ? [path.dirname(document.uri.fsPath)] : [];
      },
      deckPath: (key) => this.document(key)?.uri.fsPath ?? key,
      isFile: (key) => this.document(key)?.uri.scheme === "file",
      log: (message) => this.editor.log(message),
      message: (level, text) => {
        if (level === "error") void vscode.window.showErrorMessage(text);
        else if (level === "warn") void vscode.window.showWarningMessage(text);
        else void vscode.window.showInformationMessage(text);
      },
      confirm: (message, buttons) => Promise.resolve(vscode.window.showInformationMessage(message, { modal: true }, ...buttons)),
      input: (options) => Promise.resolve(vscode.window.showInputBox({ title: options.title, prompt: options.prompt, value: options.value, ignoreFocusOut: true })),
      pickFolder: async (options) => {
        const picked = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, title: options.title, openLabel: options.openLabel });
        return picked?.[0]?.fsPath;
      },
      clipboardWrite: (text) => Promise.resolve(vscode.env.clipboard.writeText(text)),
      clipboardRead: () => Promise.resolve(vscode.env.clipboard.readText()),
      withProgress: (title, run) => Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, () => run())),
      openGuest: async (sessionId, relativePath, workspace) => {
        this.files.mount(sessionId, workspace);
        const uri = liveDocumentUri(sessionId, relativePath);
        await vscode.commands.executeCommand("vscode.openWith", uri, VIEW_TYPE);
        return uri.toString();
      },
      mountGuest: (sessionId, workspace) => this.files.mount(sessionId, workspace),
      unmountGuest: (sessionId) => this.files.unmount(sessionId),
      hasOtherEditors: async (key) => vscode.window.tabGroups.all.flatMap((group) => group.tabs).some((tab) => tab.input instanceof vscode.TabInputCustom && tab.input.uri.toString() === key),
      status: (text) => {
        if (!text) {
          this.statusBar.hide();
          return;
        }
        this.statusBar.text = `$(broadcast) ${text}`;
        this.statusBar.show();
      },
      embedMedia: async (key, elementIds) => {
        const document = this.document(key);
        if (document) await this.editor.embedLinkedMedia(document, elementIds);
      },
      embedBibliography: async (key) => {
        const document = this.document(key);
        if (document) await this.editor.embedBibliographyFile(document);
      }
    };
  }

  private document(key: string): vscode.TextDocument | undefined {
    return vscode.workspace.textDocuments.find((document) => document.uri.toString() === key);
  }
}

function relayConfig(): RelayConfig {
  const config = vscode.workspace.getConfiguration("slidepix");
  const mode = config.get<string>("live.relayMode", "default");
  const urls = config.get<string[]>("live.relayUrls", []) ?? [];
  if (mode === "disabled") return { mode: "disabled", urls: [] };
  if (mode === "custom") return { mode: "custom", urls };
  return { mode: "default", urls: [] };
}

export type { HostToWebviewMessage };
