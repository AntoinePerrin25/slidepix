import { describe, expect, it } from "vitest";
import { MANIM_QUALITY_FLAG, manimElementAspectRatio, manimRenderFingerprint, manimRenderResolution, manimScriptFileLabel, manimSettingsFingerprint } from "./manim.js";

describe("manim helpers", () => {
  it("maps orientation to slide aspect ratio", () => {
    expect(manimElementAspectRatio()).toBe(16 / 9);
    expect(manimElementAspectRatio("horizontal")).toBe(16 / 9);
    expect(manimElementAspectRatio("vertical")).toBe(9 / 16);
  });

  it("builds Manim CLI resolution for 16:9 and 9:16", () => {
    expect(manimRenderResolution("horizontal", "low")).toEqual({ width: 854, height: 480 });
    expect(manimRenderResolution("vertical", "low")).toEqual({ width: 480, height: 854 });
    expect(manimRenderResolution("horizontal", "high")).toEqual({ width: 1920, height: 1080 });
    expect(manimRenderResolution("vertical", "high")).toEqual({ width: 1080, height: 1920 });
  });

  it("includes orientation in settings fingerprint", () => {
    const base = {
      script: "a.py",
      scene: "S",
      output: "image" as const,
      quality: "medium" as const,
      transparent: false
    };
    const horizontal = manimSettingsFingerprint({ ...base, orientation: "horizontal" });
    const vertical = manimSettingsFingerprint({ ...base, orientation: "vertical" });
    expect(horizontal).not.toBe(vertical);
    expect(manimSettingsFingerprint({ ...base, orientation: "horizontal", script: undefined, scene: undefined })).toContain("\"script\":\"\"");
    expect(manimSettingsFingerprint({ output: "image", quality: "low", transparent: false } as Parameters<typeof manimSettingsFingerprint>[0])).toContain("\"orientation\":\"horizontal\"");
    expect(manimSettingsFingerprint({ ...base, orientation: "horizontal", quality: "production", transparent: true })).not.toBe(horizontal);
    expect(manimRenderResolution("horizontal", "medium")).toEqual({ width: 1280, height: 720 });
    expect(manimRenderResolution("vertical", "production")).toEqual({ width: 2160, height: 3840 });
  });

  it("separates a settings key from the script hash and labels the script file", () => {
    expect(manimRenderFingerprint("settings", "hash")).toBe("settings\0hash");
    expect(manimRenderFingerprint("settings", "a")).not.toBe(manimRenderFingerprint("settings", "b"));
    expect(manimRenderFingerprint("left", "script")).not.toBe(manimRenderFingerprint("right", "script"));
    expect(manimScriptFileLabel()).toBe("manim.py");
    expect(manimScriptFileLabel("  scenes/intro.manim.py  ")).toBe("intro.manim.py");
    expect(manimScriptFileLabel("scenes\\intro.manim.py")).toBe("intro.manim.py");
    expect(MANIM_QUALITY_FLAG).toEqual({ low: "-ql", medium: "-qm", high: "-qh", production: "-qp" });
  });
});
