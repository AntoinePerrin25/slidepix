/** @type {import('@stryker-mutator/core').PartialStrykerOptions} */
export default {
  testRunner: "vitest",
  plugins: ["@stryker-mutator/vitest-runner"],
  vitest: {
    dir: "packages/core",
    related: true
  },
  mutate: [
    "packages/core/src/assets.ts",
    "packages/core/src/groups.ts",
    "packages/core/src/animations.ts",
    "packages/core/src/manim.ts",
    "packages/core/src/vector.ts"
  ],
  coverageAnalysis: "perTest",
  concurrency: 4,
  reporters: ["clear-text", "json", "progress"],
  jsonReporter: { fileName: "reports/mutation/core.json" },
  thresholds: { high: 80, low: 60, break: null },
  timeoutMS: 20000,
  dryRunTimeoutMinutes: 3,
  ignorePatterns: ["reports", "packages/extension/media", "**/*.vsix"]
};
