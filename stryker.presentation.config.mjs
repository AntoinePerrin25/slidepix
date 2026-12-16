/** @type {import('@stryker-mutator/core').PartialStrykerOptions} */
export default {
  testRunner: "vitest",
  plugins: ["@stryker-mutator/vitest-runner"],
  vitest: {
    configFile: "packages/extension/vitest.config.ts",
    related: true
  },
  mutate: ["packages/extension/src/presentation.ts"],
  coverageAnalysis: "perTest",
  concurrency: 4,
  reporters: ["clear-text", "json", "progress"],
  jsonReporter: { fileName: "reports/mutation/presentation.json" },
  thresholds: { high: 80, low: 60, break: null },
  timeoutMS: 20000,
  dryRunTimeoutMinutes: 3,
  ignorePatterns: ["reports", "packages/extension/media", "**/*.vsix"]
};
