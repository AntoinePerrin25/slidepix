import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { createDeck, deckWarnings, parseDeckText, serializeDeck } from "@slidepix/core";
import { uniqueDeckFilename } from "./create-deck";
import { SlidePixEditorProvider, VIEW_TYPE } from "./editor";
import { exportPptx } from "./pptx-export-command";
import { exportProject } from "./project-export-command";
import { exportWeb } from "./web-export-command";
import { configureGitCollaboration, removeGitCollaboration, resolveGitConflict } from "./git-collaboration";
import { skillInstallations, skillSourceCandidates } from "./agent-skills";
import { mcpTargets, mergeMcpTarget, slidepixMcpProcess, type McpTarget } from "./mcp-config";
import { LiveCollaboration } from "./live/manager";
import { startDevWatchers } from "./dev-reload";

export function activate(context: vscode.ExtensionContext): void {
  const editor = new SlidePixEditorProvider(context);
  const live = new LiveCollaboration(context, editor);
  editor.attachLive(live);
  editor.showLog();
  const devReload = startDevWatchers({
    enabled: context.extensionMode === vscode.ExtensionMode.Development,
    extensionDir: context.extensionPath,
    onWebviewChange: () => editor.reloadWebviews(),
    onExtensionChange: () => void vscode.commands.executeCommand("workbench.action.reloadWindow"),
    log: (message) => editor.log(message)
  });
  context.subscriptions.push(
    editor.register(),
    live.register(),
    devReload,
    vscode.commands.registerCommand("slidepix.showLog", () => editor.showLog()),
    vscode.commands.registerCommand("slidepix.dismissWarnings", () => {
      const document = editor.currentDocument();
      if (!document) return;
      const parsed = parseDeckText(document.getText());
      if (!parsed.ok) return;
      for (const warning of deckWarnings(parsed.deck)) editor.dismissWarning(warning.key);
    }),
    vscode.commands.registerCommand("slidepix.createDeck", (selected?: vscode.Uri) => createDeckCommand(selected, editor)),
    vscode.commands.registerCommand("slidepix.exportPdf", () => { const document = editor.currentDocument(); return document && editor.requestCapture(document, "pdf"); }),
    vscode.commands.registerCommand("slidepix.exportPng", () => { const document = editor.currentDocument(); return document && editor.requestCapture(document, "png"); }),
    vscode.commands.registerCommand("slidepix.exportPptx", () => { editor.log("command exportPptx"); return withDeck(editor, async (deck, document) => { await live.ensureAssets(document); return exportPptx(context, deck, editor.locationOf(document).deckPath); }); }),
    vscode.commands.registerCommand("slidepix.exportWeb", () => { editor.log("command exportWeb"); return withDeck(editor, async (deck, document) => { await live.ensureAssets(document); return exportWeb(deck, editor.locationOf(document).deckPath); }); }),
    vscode.commands.registerCommand("slidepix.exportProject", () => { editor.log("command exportProject"); return withDeck(editor, async (deck, document) => { await live.ensureAssets(document); return exportProject(deck, editor.locationOf(document).deckPath); }); }),
    vscode.commands.registerCommand("slidepix.present", () => editor.currentDocument() && editor.present(editor.currentDocument()!, false)),
    vscode.commands.registerCommand("slidepix.presenter", () => editor.currentDocument() && editor.present(editor.currentDocument()!, true)),
    vscode.commands.registerCommand("slidepix.configureMcp", () => configureMcp(context, editor)),
    vscode.commands.registerCommand("slidepix.configureGitCollaboration", () => reportGitError(editor, "configure Git collaboration", () => configureGitCollaboration(context, editor.currentDocument()))),
    vscode.commands.registerCommand("slidepix.removeGitCollaboration", () => reportGitError(editor, "remove Git collaboration", () => removeGitCollaboration(context, editor.currentDocument()))),
    vscode.commands.registerCommand("slidepix.resolveGitConflict", () => reportGitError(editor, "resolve the Git conflict", () => resolveGitConflict(editor.currentDocument()))),
    vscode.commands.registerCommand("slidepix.startLive", () => { const document = editor.currentDocument(); return document && live.start(document); }),
    vscode.commands.registerCommand("slidepix.joinLive", () => live.join()),
    vscode.commands.registerCommand("slidepix.copyLiveInvite", () => { const document = editor.currentDocument(); return document && live.copyInvite(document); }),
    vscode.commands.registerCommand("slidepix.stopLive", () => live.stop(editor.currentDocument())),
    vscode.commands.registerCommand("slidepix.saveLiveCopy", () => { const document = editor.currentDocument(); return document && live.saveCopy(document); })
  );
}

export function deactivate(): void {}

async function reportGitError(editor: SlidePixEditorProvider, action: string, operation: () => Promise<void>): Promise<void> {
  editor.log(`command ${action}`);
  try {
    await operation();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    editor.log(`could not ${action}: ${detail}`, "error");
    void vscode.window.showErrorMessage(`SlidePix could not ${action}: ${detail}`);
  }
}

async function createDeckCommand(selected: vscode.Uri | undefined, editor: SlidePixEditorProvider): Promise<void> {
  editor.log("command createDeck");
  const directory = await deckCreationDirectory(selected, editor);
  if (!directory) {
    editor.log("createDeck: no workspace folder", "warn");
    return void vscode.window.showWarningMessage("Open a workspace folder before creating a SlidePix deck.");
  }
  const destination = await uniqueUntitledDeckUri(directory);
  await vscode.workspace.fs.writeFile(destination, Buffer.from(serializeDeck(createDeck()), "utf8"));
  await vscode.commands.executeCommand("vscode.openWith", destination, VIEW_TYPE);
}

async function uniqueUntitledDeckUri(directory: vscode.Uri): Promise<vscode.Uri> {
  let names: string[] = [];
  try { names = (await vscode.workspace.fs.readDirectory(directory)).map(([name]) => name); }
  catch { /* An unreadable folder still gets untitled.slidepix.json. */ }
  return vscode.Uri.joinPath(directory, uniqueDeckFilename(names));
}

async function deckCreationDirectory(selected: vscode.Uri | undefined, editor: SlidePixEditorProvider): Promise<vscode.Uri | undefined> {
  const candidate = asFileUri(selected) ?? asFileUri(editor.currentDocument()?.uri) ?? asFileUri(activeEditorUri());
  if (candidate) {
    try {
      const stat = await vscode.workspace.fs.stat(candidate);
      return stat.type & vscode.FileType.Directory ? candidate : vscode.Uri.joinPath(candidate, "..");
    } catch { /* Fall back to the workspace root. */ }
  }
  return vscode.workspace.workspaceFolders?.[0]?.uri;
}

function activeEditorUri(): vscode.Uri | undefined {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputNotebook) return input.uri;
  return vscode.window.activeTextEditor?.document.uri;
}

function asFileUri(value: unknown): vscode.Uri | undefined {
  return value instanceof vscode.Uri && value.scheme === "file" ? value : undefined;
}

async function withDeck(editor: SlidePixEditorProvider, action: (deck: import("@slidepix/core").Deck, document: vscode.TextDocument) => Promise<unknown>): Promise<void> {
  const document = editor.currentDocument();
  if (!document) {
    editor.log("command requires an open deck", "warn");
    return void vscode.window.showWarningMessage("Open a SlidePix deck first.");
  }
  const parsed = parseDeckText(document.getText());
  if (!parsed.ok) {
    editor.log(parsed.message, "error");
    return void vscode.window.showErrorMessage(parsed.message);
  }
  await action(parsed.deck, document);
}

async function configureMcp(context: vscode.ExtensionContext, editor: SlidePixEditorProvider): Promise<void> {
  editor.log("command configureMcp");
  const server = slidepixMcpProcess(
    process.execPath,
    vscode.Uri.joinPath(context.extensionUri, "dist", "mcp.cjs").fsPath
  );
  const userDirectory = path.resolve(context.globalStorageUri.fsPath, "..", "..");
  const targets = mcpTargets(os.homedir(), userDirectory, process.platform);
  const choice = await vscode.window.showInformationMessage(
    "Add the SlidePix MCP server for Cursor, VS Code, Codex, Claude Code, and Claude Desktop, and install the agent skills in the shared skill folders? The server is the copy inside this extension and runs with the editor's Node. Existing SlidePix skills are replaced. Start a new chat. If slidepix is already connected, reload that MCP server so it loads this extension.",
    "Add",
    "Cancel"
  );
  if (choice !== "Add") {
    editor.log("configureMcp dismissed");
    return;
  }
  const written: string[] = [];
  const failed: string[] = [];
  for (const target of targets) {
    try {
      await writeMcpTarget(target, server);
      written.push(target.filePath);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      failed.push(`${target.filePath}: ${detail}`);
    }
  }
  try {
    const source = await skillSourceRoot(context.extensionPath);
    for (const skill of skillInstallations(os.homedir())) {
      await copySkill(path.join(source, skill.name), skill.destination);
      written.push(skill.destination);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    failed.push(detail);
  }
  if (!written.length) {
    editor.log(`configureMcp failed: ${failed.join(" ")}`, "error");
    return void vscode.window.showErrorMessage(`SlidePix could not install MCP. ${failed.join(" ")}`);
  }
  const summary = "SlidePix MCP and agent skills were installed. Existing SlidePix skills were replaced. Start a new chat to use them.";
  editor.log(summary);
  void vscode.window.showInformationMessage(failed.length ? `${summary} Skipped: ${failed.join(" ")}` : summary);
}

async function writeMcpTarget(target: McpTarget, server: ReturnType<typeof slidepixMcpProcess>): Promise<void> {
  const merged = mergeMcpTarget(await readOptionalText(target.filePath), target, server);
  const destination = vscode.Uri.file(target.filePath);
  await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(target.filePath)));
  await vscode.workspace.fs.writeFile(destination, Buffer.from(merged, "utf8"));
}

async function skillSourceRoot(extensionPath: string): Promise<string> {
  for (const candidate of skillSourceCandidates(extensionPath)) {
    try {
      await vscode.workspace.fs.stat(vscode.Uri.file(path.join(candidate, "slidepix-pres", "SKILL.md")));
      return candidate;
    } catch {
      // Try the packaged copy, then the repository skills.
    }
  }
  throw new Error("SlidePix agent skills were not found in the extension.");
}

async function copySkill(source: string, destination: string): Promise<void> {
  try {
    await vscode.workspace.fs.delete(vscode.Uri.file(destination), { recursive: true, useTrash: false });
  } catch {
    // The skill folder is created below when it is not there yet.
  }
  const entries = await vscode.workspace.fs.readDirectory(vscode.Uri.file(source));
  await vscode.workspace.fs.createDirectory(vscode.Uri.file(destination));
  for (const [name, type] of entries) {
    if (type !== vscode.FileType.File) continue;
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(path.join(source, name)));
    await vscode.workspace.fs.writeFile(vscode.Uri.file(path.join(destination, name)), bytes);
  }
}

async function readOptionalText(filePath: string): Promise<string | undefined> {
  try {
    return Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.file(filePath))).toString("utf8");
  } catch {
    return undefined;
  }
}
