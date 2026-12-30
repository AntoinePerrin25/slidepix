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
import { configuredSlidepixServerPath, mcpServerPathConflict, mcpTargets, mergeMcpTarget, slidepixMcpProcess, workspaceMcpTargets, type McpTarget } from "./mcp-config";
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
  if (context.extensionMode === vscode.ExtensionMode.Development) {
    void bindDevelopmentMcp(context, editor);
  }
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
  const serverPath = vscode.Uri.joinPath(context.extensionUri, "dist", "mcp.cjs").fsPath;
  const server = slidepixMcpProcess(process.execPath, serverPath);
  const development = context.extensionMode === vscode.ExtensionMode.Development;
  const userDirectory = path.resolve(context.globalStorageUri.fsPath, "..", "..");
  const targets = development
    ? workspaceFolders().flatMap((folder) => workspaceMcpTargets(folder))
    : mcpTargets(os.homedir(), userDirectory, process.platform);
  const choice = await vscode.window.showInformationMessage(
    development
      ? "Point this workspace's SlidePix MCP at the Extension Development Host build? User-level MCP configs and other IDE windows stay on their current server. Reload the SlidePix MCP server in this window after adding it."
      : "Add the SlidePix MCP server for Cursor, VS Code, Codex, Claude Code, and Claude Desktop, and install the agent skills in the shared skill folders? The server is the copy inside this extension and runs with the editor's Node. Existing SlidePix skills are replaced. Start a new chat. If slidepix is already connected, reload that MCP server so it loads this extension.",
    "Add",
    "Cancel"
  );
  if (choice !== "Add") {
    editor.log("configureMcp dismissed");
    return;
  }
  const written: string[] = [];
  const failed: string[] = [];
  if (development && !targets.length) failed.push("Open the SlidePix folder as a workspace before binding the development MCP server.");
  for (const target of targets) {
    try {
      const previous = configuredSlidepixServerPath(await readOptionalText(target.filePath), target);
      await writeMcpTarget(target, server);
      written.push(target.filePath);
      if (mcpServerPathConflict(previous, serverPath)) {
        editor.log(`configureMcp replaced ${previous} with ${serverPath} in ${target.filePath}`);
      }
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
  const summary = development
    ? "This workspace now uses the Extension Development Host SlidePix MCP server. User-level configs were left unchanged. Reload the SlidePix MCP server, then start a new chat."
    : "SlidePix MCP and agent skills were installed. Existing SlidePix skills were replaced. Start a new chat to use them.";
  editor.log(summary);
  void vscode.window.showInformationMessage(failed.length ? `${summary} Skipped: ${failed.join(" ")}` : summary);
}

async function bindDevelopmentMcp(context: vscode.ExtensionContext, editor: SlidePixEditorProvider): Promise<void> {
  const serverPath = vscode.Uri.joinPath(context.extensionUri, "dist", "mcp.cjs").fsPath;
  try {
    await vscode.workspace.fs.stat(vscode.Uri.file(serverPath));
  } catch {
    editor.log(`Development MCP server is missing at ${serverPath}. Run pnpm build.`, "warn");
    return;
  }
  const server = slidepixMcpProcess(process.execPath, serverPath);
  const folders = workspaceFolders();
  if (!folders.length) {
    editor.log("Development MCP was not bound because no workspace folder is open.", "warn");
    return;
  }
  for (const folder of folders) {
    for (const target of workspaceMcpTargets(folder)) {
      try {
        const previous = configuredSlidepixServerPath(await readOptionalText(target.filePath), target);
        await writeMcpTarget(target, server);
        if (mcpServerPathConflict(previous, serverPath)) {
          editor.log(`Development MCP replaced ${previous} with ${serverPath} in ${target.filePath}`);
        } else {
          editor.log(`Development MCP bound to ${serverPath} in ${target.filePath}`);
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        editor.log(`Development MCP could not write ${target.filePath}: ${detail}`, "warn");
      }
    }
  }
}

function workspaceFolders(): string[] {
  return vscode.workspace.workspaceFolders?.filter((folder) => folder.uri.scheme === "file").map((folder) => folder.uri.fsPath) ?? [];
}

async function writeMcpTarget(target: McpTarget, server: ReturnType<typeof slidepixMcpProcess>): Promise<void> {
  const destination = vscode.Uri.file(target.filePath);
  await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(target.filePath)));
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const merged = mergeMcpTarget(await readOptionalText(target.filePath), target, server);
      await vscode.workspace.fs.writeFile(destination, Buffer.from(merged, "utf8"));
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Could not write the MCP configuration.");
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
