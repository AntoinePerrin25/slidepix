import { describe, expect, it } from "vitest";
import { enqueueDocumentEdit } from "./serialized-edit";

describe("document edit queue", () => {
  it("runs replacements for one URI one at a time and lets other URIs overlap", async () => {
    const order: string[] = [];
    let releaseFirst: () => void = () => undefined;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const same = enqueueDocumentEdit("deck-a", async () => {
      order.push("a-start");
      await firstGate;
      order.push("a-end");
      return "a";
    });
    const sameAgain = enqueueDocumentEdit("deck-a", async () => {
      order.push("a2");
      return "a2";
    });
    const other = enqueueDocumentEdit("deck-b", async () => {
      order.push("b");
      return "b";
    });

    await other;
    expect(order).toEqual(["a-start", "b"]);
    releaseFirst();
    await expect(same).resolves.toBe("a");
    await expect(sameAgain).resolves.toBe("a2");
    expect(order).toEqual(["a-start", "b", "a-end", "a2"]);
  });
});
