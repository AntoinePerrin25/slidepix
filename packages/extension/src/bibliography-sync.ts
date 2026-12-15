export type BibliographyBaseline = { source: string; fileKey: string };

export type BibliographyWritePlan = {
  action: "remember" | "skip" | "write" | "diverged";
  baseline: BibliographyBaseline;
  clearImportFailure?: boolean;
  message?: string;
};

const DIVERGED = "The bibliography file on disk differs from this deck, so SlidePix kept the deck text and left the file unchanged.";

/** Write the linked or embedded bibliography only when its deck source changed and the file has not diverged. */
export function planBibliographyWrite(input: {
  baseline?: BibliographyBaseline;
  source: string;
  fileKey: string;
  disk: string | null;
  missing: boolean;
  importFailed: boolean;
}): BibliographyWritePlan {
  const next = { source: input.source, fileKey: input.fileKey };
  if (input.importFailed && input.disk !== input.source) {
    return { action: "skip", baseline: input.baseline ?? next };
  }
  const clearImportFailure = input.importFailed && input.disk === input.source ? true : undefined;
  const sameFile = input.baseline?.fileKey === input.fileKey;
  if (!sameFile) {
    if (input.missing) return { action: "write", baseline: next, clearImportFailure };
    if (input.disk === input.source) return { action: "remember", baseline: next, clearImportFailure };
    return { action: "diverged", baseline: next, message: DIVERGED };
  }
  if (input.source === input.baseline!.source) return { action: "skip", baseline: input.baseline!, clearImportFailure };
  if (input.missing || input.disk === input.baseline!.source || input.disk === input.source) {
    return { action: "write", baseline: next, clearImportFailure };
  }
  return { action: "diverged", baseline: next, message: DIVERGED };
}
