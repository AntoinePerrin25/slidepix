export { uniqueDeckFilename } from "./create-deck.js";
export { revisionForText } from "./document-revision.js";
export { DeckSession, type SessionCommands } from "./session.js";
export type { IdeFiles, IdePick, IdePort, SlidePixSettings } from "./ide.js";
export { selectionHighlightOf } from "./ide.js";
export { nodeFiles, storeEmbeddedBytes } from "./files.js";
export {
  DRIVER_NAME,
  MANAGED_ATTRIBUTES,
  MANAGED_MARKER,
  addManagedAttributes,
  attributesPatch,
  hasManagedMarkers,
  installSharedMergeDriver,
  ownsGitConfiguration,
  readOptionalText,
  removeManagedAttributes,
  sharedMergeDriverCommand
} from "./git-driver.js";
export { findGitRoot, git, gitUnset, gitValue, resolveGitConflictAt } from "./git-resolve.js";
export { jetbrainsSkillInstallations, skillInstallations, skillSourceCandidates } from "./agent-skills.js";
export { jetbrainsMcpTargets, mcpTargets, mergeMcpTarget, slidepixMcpProcess, type McpTarget } from "./mcp-config.js";
export { LiveCoordinator, type LiveUi } from "./live/coordinator.js";
export type { SessionLive } from "./live/session-live.js";
export type { RelayConfig } from "./live/transport.js";
export { buildProjectArchive, readStoredZip } from "./project-export.js";
export { EditorServer, injectHostBridge } from "./editor-server.js";
