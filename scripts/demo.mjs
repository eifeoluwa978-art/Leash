#!/usr/bin/env node
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: "inherit", cwd: root, ...opts });
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(" ")} exited ${code}`));
    });
  });
}

function start(cmd, args) {
  const child = spawn(cmd, args, { stdio: "inherit", cwd: root });
  child.on("exit", (code) => {
    if (code) console.error(`${cmd} exited ${code}`);
  });
  return child;
}

async function waitFor(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 402) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out waiting for ${url}`);
}

await run("npm", ["--prefix", "dashboard", "run", "build"]);

const api = start("node", ["api/server.mjs"]);
const dash = start("node", ["scripts/dashboard-server.mjs"]);

const stop = () => {
  api.kill("SIGTERM");
  dash.kill("SIGTERM");
};
process.on("SIGINT", () => {
  stop();
  process.exit(0);
});
process.on("SIGTERM", () => {
  stop();
  process.exit(0);
});

await waitFor("http://127.0.0.1:4021/health");
await waitFor("http://127.0.0.1:4173/api/state");

console.log("\nDashboard: http://127.0.0.1:4173");
console.log("Paid API:   http://127.0.0.1:4021/weather?city=Lisbon");
console.log("Running the agent once against the paid weather API...\n");

try {
  await run("node", ["agent/run.mjs", "Lisbon"]);
} catch (err) {
  console.error(String(err.message || err));
}

console.log("\nDemo is running. Open the dashboard, then Ctrl+C to stop.");
