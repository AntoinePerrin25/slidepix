import * as path from "node:path";
import * as vscode from "vscode";
import {
  addManagedAttributes,
  attributesPatch,
  DRIVER_NAME,
  hasManagedMarkers,
  installSharedMergeDriver,
  MANAGED_ATTRIBUTES,
  MANAGED_MARKER,
  ownsGitConfiguration,
  readOptionalText,
  removeManagedAttributes,
  sharedMergeDriverCommand,
  findGitRoot,
  git,
  gitUnset,
  gitValue,
  resolveGitConflictAt
} from "@slidepix/host";

export { addManagedAttributes, MANAGED_ATTRIBUTES, ownsGitConfiguration, removeManagedAttributes };

export async function configureGitCollaboration(context: vscode.ExtensionContext, document?: vscode.TextDocument): Promise<void> {
  if (!document) return void vscode.window.showWarningMessage("Open a SlidePix deck inside a Git repository first.");
  const root = await findGitRoot(document.uri.fsPath);
  if (!root) return void vscode.window.showErrorMessage("The active SlidePix deck is not inside a Git repository, or Git is unavailable.");
  const driver = sharedMergeDriverCommand();
  const attributesPath = path.join(root, ".gitattributes");
  const currentAttributes = await readOptionalText(attributesPath);
  const detail = [
    `Repository: ${root}`,
    "",
    ".gitattributes patch:",
    attributesPatch(currentAttributes),
    "",
    "Repository-local Git configuration:",
    `merge.slidepix.name = ${DRIVER_NAME}`,
    `merge.slidepix.driver = ${driver}`
  ].join("\n");
  const choice = await vscode.window.showInformationMessage("Configure reliable SlidePix Git merging for this repository?", { modal: true, detail }, "Configure");
  if (choice !== "Configure") return;
  await installSharedMergeDriver(vscode.Uri.joinPath(context.extensionUri, "dist", "merge-driver.cjs").fsPath, process.execPath);
  await vscode.workspace.fs.writeFile(vscode.Uri.file(attributesPath), Buffer.from(addManagedAttributes(currentAttributes), "utf8"));
  await git(root, ["config", "--local", "merge.slidepix.name", DRIVER_NAME]);
  await git(root, ["config", "--local", "merge.slidepix.driver", driver]);
  await git(root, ["config", "--local", MANAGED_MARKER, "true"]);
  void vscode.window.showInformationMessage("SlidePix Git collaboration is configured for this repository.");
}

export async function removeGitCollaboration(_context: vscode.ExtensionContext, document?: vscode.TextDocument): Promise<void> {
  if (!document) return void vscode.window.showWarningMessage("Open a SlidePix deck inside the configured Git repository first.");
  const root = await findGitRoot(document.uri.fsPath);
  if (!root) return void vscode.window.showErrorMessage("The active SlidePix deck is not inside a Git repository, or Git is unavailable.");
  const expectedDriver = sharedMergeDriverCommand();
  const configuredName = await gitValue(root, "merge.slidepix.name");
  const configuredDriver = await gitValue(root, "merge.slidepix.driver");
  const marker = await gitValue(root, MANAGED_MARKER);
  const choice = await vscode.window.showWarningMessage("Remove SlidePix Git collaboration from this repository?", { modal: true, detail: `Repository: ${root}\n\nThe managed .gitattributes block and matching repository-local Git settings will be removed.` }, "Remove");
  if (choice !== "Remove") return;
  const attributesPath = path.join(root, ".gitattributes");
  const currentAttributes = await readOptionalText(attributesPath);
  const nextAttributes = removeManagedAttributes(currentAttributes);
  if (nextAttributes !== currentAttributes) await vscode.workspace.fs.writeFile(vscode.Uri.file(attributesPath), Buffer.from(nextAttributes, "utf8"));
  else if (hasManagedMarkers(currentAttributes)) void vscode.window.showWarningMessage("The SlidePix .gitattributes block was customized or incomplete, so it was preserved for manual review.");
  if (ownsGitConfiguration(marker, configuredName, configuredDriver, expectedDriver)) {
    await gitUnset(root, "merge.slidepix.name");
    await gitUnset(root, "merge.slidepix.driver");
    await gitUnset(root, MANAGED_MARKER);
    void vscode.window.showInformationMessage("SlidePix Git collaboration was removed from this repository.");
  } else if (!marker && !configuredName && !configuredDriver) {
    void vscode.window.showInformationMessage("No matching SlidePix Git collaboration settings were present in this repository.");
  } else {
    void vscode.window.showWarningMessage("The .gitattributes block was removed, but customized Git merge settings were preserved.");
  }
}

export async function resolveGitConflict(document?: vscode.TextDocument): Promise<void> {
  if (!document) return void vscode.window.showWarningMessage("Open the conflicted SlidePix deck first.");
  const { replaceDocument } = await import("./editor");
  await resolveGitConflictAt(document.uri.fsPath, {
    warn: (message) => void vscode.window.showWarningMessage(message),
    error: (message) => void vscode.window.showErrorMessage(message),
    info: (message) => void vscode.window.showInformationMessage(message),
    pick: async (title, placeholder, items) => {
      const picked = await vscode.window.showQuickPick(items.map((item) => ({ label: item.label, description: item.description, id: item.id })), { title, placeHolder: placeholder });
      return picked?.id;
    },
    confirm: async (message, button) => (await vscode.window.showInformationMessage(message, button)) === button,
    text: () => document.getText(),
    apply: (text, baseRevision) => replaceDocument(document, text, baseRevision),
    save: () => Promise.resolve(document.save())
  });
}
