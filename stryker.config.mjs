import process from "node:process";

// Each change runs the area's whole test command, and most tests here start their own
// Workers runtime (miniflare). So the source is split into areas, and each area runs
// only the tests that cover it. mutation.yml runs one job per area.
const root = "src/cloudflare";
const areas = {
  storage: {
    mutate: ["*.ts", "commit/**/*.ts", "d1/**/*.ts", "quad-store/**/*.ts"],
    tests: [
      "d1/",
      "quad-store/",
      "create-cloudflare-sdk.test.ts",
      "load-policy.test.ts",
      "purge-world.test.ts",
      "smoke-query-miniflare.test.ts",
      "validate-world-id.test.ts",
      "world-isolation.test.ts",
    ],
  },
  "rdfjs-store": {
    mutate: ["rdfjs-store/**/*.ts"],
    tests: ["rdfjs-store/", "parity-suite.test.ts", "world-isolation.test.ts"],
  },
  schema: {
    mutate: ["schema/**/*.ts"],
    tests: ["schema/", "world-isolation.test.ts"],
  },
  provenance: {
    mutate: ["provenance/**/*.ts"],
    tests: ["provenance/"],
  },
  inference: {
    mutate: ["inference/**/*.ts"],
    tests: ["inference/"],
  },
  "search-index": {
    mutate: ["search-index/**/*.ts"],
    tests: ["search-index/", "world-fts-window.test.ts"],
  },
};

const area = areas[process.env.MUTATION_AREA];
if (!area) {
  throw new Error(
    `Set MUTATION_AREA to one of: ${Object.keys(areas).join(", ")}`,
  );
}

export default {
  testRunner: "command",
  commandRunner: {
    // d1-default-batch-size writes thousands of quads in 11 seconds, too slow to run
    // for every change.
    command: [
      "bun test --bail --timeout 120000",
      '--path-ignore-patterns "**/d1-default-batch-size.test.ts"',
      ...area.tests.map((test) => `${root}/${test}`),
    ].join(" "),
  },
  coverageAnalysis: "off",
  mutate: [
    ...area.mutate.map((files) => `${root}/${files}`),
    "!src/**/*.test.ts",
    "!src/**/*-test-helpers.ts",
    "!src/**/d1-test-substrate.ts",
    "!src/**/fake-vector-search-index.ts",
  ],
  concurrency: 4,
  // Stryker times the tests alone, then runs four at once, which is slower. With the
  // usual limit (1.5 times), tests that were only slow counted as caught.
  timeoutFactor: 5,
  reporters: ["clear-text", "html", "json"],
  thresholds: { break: null },
};
