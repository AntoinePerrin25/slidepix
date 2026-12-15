import { describe, expect, it } from "vitest";
import { LIVE_LIMITS } from "./limits";
import { guestUploadDisposition } from "./host-session";

describe("guest asset uploads", () => {
  it("stores a file named upload once its metadata arrives and rejects oversized bytes", () => {
    const bytes = new Uint8Array([1, 2, 3]);
    expect(guestUploadDisposition({
      name: "upload",
      mime: "text/plain",
      size: bytes.byteLength,
      sha256: "abc",
      bytes,
      metadataReady: false
    }, LIVE_LIMITS.maxAssetBytes)).toBe("wait");
    expect(guestUploadDisposition({
      name: "upload",
      mime: "text/plain",
      size: bytes.byteLength,
      sha256: "abc",
      bytes,
      metadataReady: true
    }, LIVE_LIMITS.maxAssetBytes)).toBe("ready");
    expect(guestUploadDisposition({
      name: "picture.png",
      mime: "image/png",
      size: LIVE_LIMITS.maxAssetBytes + 1,
      sha256: "abc",
      bytes,
      metadataReady: true
    }, LIVE_LIMITS.maxAssetBytes)).toBe("too-large");
  });
});