import type { HostToWebviewMessage } from "@slidepix/core";
import { diffDocumentLines, type DiffRow } from "./text-diff";

type VersionDiffResult = Extract<HostToWebviewMessage, { type: "versionDiffResult" }>;

export function VersionDiffPanel({ result, onClose }: { result: VersionDiffResult; onClose: () => void }) {
  const rows = result.status === "different" ? diffDocumentLines(result.committed ?? "", result.current ?? "") : [];
  return (
    <section className="version-diff" role="dialog" aria-label="Changes from the committed version">
      <header>
        <strong>Changes from the committed version</strong>
        <button type="button" onClick={onClose}>Close</button>
      </header>
      {result.status === "same" && <p>The open file matches the committed version.</p>}
      {result.status === "untracked" && <p>This file is not in the committed history yet.</p>}
      {result.status === "unavailable" && <p>{result.message ?? "The committed version is unavailable."}</p>}
      {result.status === "different" && (
        <ol>
          {rows.map((row, index) => <DiffLine key={index} row={row} />)}
        </ol>
      )}
    </section>
  );
}

function DiffLine({ row }: { row: DiffRow }) {
  if (row.kind === "gap") return <li className="version-diff-gap">{row.count} unchanged lines</li>;
  const prefix = row.kind === "add" ? "+" : row.kind === "remove" ? "−" : " ";
  const numbers = row.kind === "add" ? `+${row.newNumber}` : row.kind === "remove" ? `−${row.oldNumber}` : `${row.oldNumber}`;
  return <li className={`version-diff-${row.kind}`}><span>{numbers}</span><span>{prefix}</span><code>{row.text || " "}</code></li>;
}
