#!/usr/bin/env node
/**
 * Demo: an MCP client drives a fresh Leash sandbox through the tool server.
 * The client never receives the owner key. Over-limit pay is refused by the
 * contract; request_approval opens a pending owner request.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ROOT } from "../lib/leash.mjs";
import {
  createSandbox,
  grantSandbox,
  publicSandbox,
  SANDBOX_POLICY,
} from "../dashboard/src/sandbox-core.js";

function show(label, result) {
  const body = result.content?.map((item) => item.text).join("\n") || JSON.stringify(result);
  console.log(`\n[${label}]${result.isError ? " error" : ""}\n${body}`);
}

const record = await createSandbox((message) => console.error(message));
const grant = await grantSandbox(record);
console.error(`sandbox ${record.contractId}`);
console.error(`grant ${grant.hash}`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leash-mcp-"));
const deploymentPath = path.join(dir, "deployment.json");
fs.writeFileSync(deploymentPath, JSON.stringify(publicSandbox(record), null, 2));

const transport = new StdioClientTransport({
  command: "node",
  args: [path.join(ROOT, "mcp/server.mjs")],
  cwd: ROOT,
  env: {
    ...process.env,
    LEASH_DEPLOYMENT: deploymentPath,
    LEASH_AGENT_SECRET: record.agentSecret,
  },
  stderr: "pipe",
});

const client = new Client({ name: "leash-demo-agent", version: "0.1.0" });
await client.connect(transport);

const tools = await client.listTools();
console.log("tools:", tools.tools.map((tool) => tool.name).join(", "));

show("get_budget", await client.callTool({ name: "get_budget", arguments: {} }));

show(
  "pay 0.5",
  await client.callTool({
    name: "pay",
    arguments: { amount: SANDBOX_POLICY.payAmount },
  }),
);

const blocked = await client.callTool({
  name: "pay",
  arguments: { amount: SANDBOX_POLICY.overLimit },
});
show("pay 2.5 blocked", blocked);
if (!blocked.isError) {
  throw new Error("over-limit pay should have been refused");
}

show(
  "request_approval",
  await client.callTool({
    name: "request_approval",
    arguments: { amount: SANDBOX_POLICY.overLimit },
  }),
);

show("list_payments", await client.callTool({ name: "list_payments", arguments: { limit: 8 } }));

await client.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("\nMCP_DEMO_OK", record.contractId);
