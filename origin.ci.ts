import { origin } from "@origin/ci";

origin({
  on: {
    pull_request: true,
    push: true,
  },
  jobs: {
    "contract-test": {
      image: "rust:1",
      inputs: ["contracts/**", "Cargo.toml", "Cargo.lock"],
      steps: ["cargo test -p leash"],
    },
    "dashboard-build": {
      image: "node:22",
      inputs: ["dashboard/**"],
      steps: [
        "npm --prefix dashboard ci",
        "npm --prefix dashboard run build",
      ],
    },
    "mcp-syntax": {
      image: "node:22",
      inputs: ["mcp/**", "lib/**", "package.json", "package-lock.json", "dashboard/src/sandbox-core.js"],
      steps: [
        "npm ci",
        "node --check mcp/server.mjs",
        "node --check mcp/demo.mjs",
        "node --check lib/leash.mjs",
      ],
    },
  },
});
