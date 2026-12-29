#!/usr/bin/env node
/**
 * Demo: an MCP client drives a fresh Leash sandbox through the tool server.
 * The client never receives the owner key. Over-limit pay is refused by the
 * contract; request_approval opens a pending owner request.
 *
 * The same run also exercises the x402-style paid API and an owner approval,
 * then writes a sanitized trace to docs/agent-trace.md. Secret keys are never
 * written to that file.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ROOT } from "../lib/leash.mjs";
import {
  approveSandbox,
  createSandbox,
  grantSandbox,
  publicSandbox,
  SANDBOX_POLICY,
} from "../dashboard/src/sandbox-core.js";

const TRACE_PATH = path.join(ROOT, "docs", "agent-trace.md");
const API_PORT = Number(process.env.LEASH_TRACE_API_PORT || 4022);
const API_PRICE = "1000000";
const SECRET_RE = /\bS[A-Z2-7]{55}\b/g;

function sanitize(value) {
  return JSON.parse(JSON.stringify(value).replace(SECRET_RE, "[redacted-secret]"));
}

function parseTool(result) {
  const text = result.content?.map((item) => item.text).join("\n") || "";
  try {
    return JSON.parse(text);
  } catch {
    return { text };
  }
}

function show(label, result) {
  const body = result.content?.map((item) => item.text).join("\n") || JSON.stringify(result);
  console.log(`\n[${label}]${result.isError ? " error" : ""}\n${body}`);
}

async function waitFor(url, tries = 40) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok || res.status === 402) return;
    } catch {
      // retry until the local API is listening
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`timed out waiting for ${url}`);
}

function explorer(hash) {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}

function renderTrace(trace) {
  const lines = [
    "# Agent trace",
    "",
    "This is a real run of the Leash MCP demo on Stellar testnet. It is not a mock transcript.",
    "Secret keys are omitted. Public account and contract addresses, tool inputs, contract results, and transaction hashes are included so a judge can open each step on stellar.expert.",
    "",
    `- Recorded at: ${trace.recordedAt}`,
    `- Client: \`${trace.client}\``,
    `- MCP server: \`mcp/server.mjs\` (agent key only; owner key is not loaded)`,
    `- Sandbox contract: [\`${trace.contract}\`](https://stellar.expert/explorer/testnet/contract/${trace.contract})`,
    `- Asset: ${trace.asset}. The public sandbox spends testnet XLM through the native Stellar Asset Contract. The showcase deployment uses Circle USDC.`,
    `- Policy: daily cap ${trace.policy.dailyCap} stroops, per-payment max ${trace.policy.perTxMax} stroops.`,
    `- Reproduce: \`npm run mcp:demo\``,
    "",
    "The MCP client in this demo is a script, not a hosted language model. Any MCP client can call the same tools. The contract still decides whether a payment settles.",
    "",
    "## Setup",
    "",
  ];

  for (const step of trace.setup) {
    lines.push(`- ${step.label}: [\`${step.hash}\`](${explorer(step.hash)})`);
  }

  lines.push("", "## Tool calls", "");

  for (const step of trace.steps) {
    lines.push(`### ${step.title}`, "");
    lines.push(`- Actor: ${step.actor}`);
    if (step.tool) lines.push(`- Tool: \`${step.tool}\``);
    if (step.input !== undefined) {
      lines.push("- Input:", "", "```json", JSON.stringify(step.input, null, 2), "```", "");
    }
    if (step.http) {
      lines.push(`- HTTP: \`${step.http.method} ${step.http.url}\` → ${step.http.status}`);
    }
    lines.push(`- Result: ${step.ok ? "ok" : "error"}`);
    if (step.hash) lines.push(`- Transaction: [\`${step.hash}\`](${explorer(step.hash)})`);
    if (step.note) lines.push(`- Note: ${step.note}`);
    lines.push("", "```json", JSON.stringify(step.output, null, 2), "```", "");
  }

  lines.push(
    "## What this trace shows",
    "",
    "1. `get_budget` reads the live session before any spend.",
    "2. `pay` settles an allowlisted payment inside the per-payment max.",
    "3. The paid API returns HTTP 402, the agent pays, and the retry with the transaction hash returns HTTP 200.",
    "4. A second use of the same payment hash is rejected.",
    "5. `pay` above the per-payment max returns `NeedsApproval` and does not move funds.",
    "6. `request_approval` opens a pending request. The owner, outside the MCP server, approves it and the payment settles.",
    "",
  );
  return lines.join("\n");
}

const steps = [];
const record = await createSandbox((message) => console.error(message));
const grant = await grantSandbox(record);
console.error(`sandbox ${record.contractId}`);
console.error(`grant ${grant.hash}`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leash-mcp-"));
const deployment = {
  ...publicSandbox(record),
  policy: {
    ...SANDBOX_POLICY,
    pricePerRequest: API_PRICE,
  },
};
const deploymentPath = path.join(dir, "deployment.json");
fs.writeFileSync(deploymentPath, JSON.stringify(deployment, null, 2));

const api = spawn("node", [path.join(ROOT, "api/server.mjs")], {
  cwd: ROOT,
  env: {
    ...process.env,
    LEASH_DEPLOYMENT: deploymentPath,
    LEASH_API_PORT: String(API_PORT),
  },
  stdio: ["ignore", "pipe", "pipe"],
});
api.stderr.on("data", (chunk) => process.stderr.write(chunk));
api.stdout.on("data", (chunk) => process.stderr.write(chunk));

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

try {
  await waitFor(`http://127.0.0.1:${API_PORT}/health`);
  await client.connect(transport);

  const tools = await client.listTools();
  console.log("tools:", tools.tools.map((tool) => tool.name).join(", "));

  const budgetResult = await client.callTool({ name: "get_budget", arguments: {} });
  show("get_budget", budgetResult);
  if (budgetResult.isError) throw new Error("get_budget failed");
  steps.push({
    title: "get_budget",
    actor: "MCP client → MCP server → Soroban RPC simulate get_budget",
    tool: "get_budget",
    input: {},
    ok: true,
    output: sanitize(parseTool(budgetResult)),
  });

  const payInput = { amount: SANDBOX_POLICY.payAmount };
  const payResult = await client.callTool({ name: "pay", arguments: payInput });
  show("pay 0.5", payResult);
  if (payResult.isError) throw new Error("in-limit pay failed");
  const paid = parseTool(payResult);
  steps.push({
    title: "pay within limits",
    actor: "MCP client → MCP server → Leash.pay signed by the agent key",
    tool: "pay",
    input: payInput,
    ok: true,
    hash: paid.hash,
    output: sanitize(paid),
  });

  const weatherUrl = `http://127.0.0.1:${API_PORT}/weather?city=Lisbon`;
  const first = await fetch(weatherUrl);
  const required = await first.json();
  console.log(`\n[402]\n${JSON.stringify(required, null, 2)}`);
  if (first.status !== 402) throw new Error(`expected 402, got ${first.status}`);
  steps.push({
    title: "Paid API returns HTTP 402",
    actor: "MCP client → x402-style paid API",
    http: { method: "GET", url: "/weather?city=Lisbon", status: first.status },
    ok: true,
    note: "No payment hash was sent. The API returns the price and payTo address. Weather is not released yet.",
    output: sanitize(required),
  });

  const offer = required.accepts[0];
  const settleInput = { to: offer.payTo, amount: String(offer.amount) };
  const settleResult = await client.callTool({ name: "pay", arguments: settleInput });
  show("pay API price", settleResult);
  if (settleResult.isError) throw new Error("API settlement pay failed");
  const settled = parseTool(settleResult);
  steps.push({
    title: "pay the 402 price",
    actor: "MCP client → MCP server → Leash.pay signed by the agent key",
    tool: "pay",
    input: settleInput,
    ok: true,
    hash: settled.hash,
    output: sanitize(settled),
  });

  const retry = await fetch(weatherUrl, { headers: { "payment-signature": settled.hash } });
  const weather = await retry.json();
  console.log(`\n[retry ${retry.status}]\n${JSON.stringify(weather, null, 2)}`);
  if (retry.status !== 200) throw new Error(`paid retry failed: ${retry.status}`);
  steps.push({
    title: "Retry the paid API with the transaction hash",
    actor: "MCP client → x402-style paid API → Soroban RPC getTransaction",
    http: { method: "GET", url: "/weather?city=Lisbon", status: retry.status },
    ok: true,
    hash: settled.hash,
    note: "The API accepts the request only after it finds a successful transfer from this Leash contract to the merchant for at least the quoted price.",
    output: sanitize(weather),
  });

  const replay = await fetch(weatherUrl, { headers: { "payment-signature": settled.hash } });
  const replayBody = await replay.json();
  console.log(`\n[replay ${replay.status}]\n${JSON.stringify({ error: replayBody.error }, null, 2)}`);
  if (replay.status !== 402 || replayBody.reason !== "payment already used") {
    throw new Error("replayed payment hash should have been rejected");
  }
  steps.push({
    title: "Replay the same payment hash",
    actor: "MCP client → x402-style paid API",
    http: { method: "GET", url: "/weather?city=Lisbon", status: replay.status },
    ok: false,
    hash: settled.hash,
    note: "The API keeps used hashes in memory for this process and rejects a second use.",
    output: sanitize({ status: replay.status, reason: replayBody.reason }),
  });

  const overInput = { amount: SANDBOX_POLICY.overLimit };
  const blocked = await client.callTool({ name: "pay", arguments: overInput });
  show("pay 2.5 blocked", blocked);
  if (!blocked.isError) throw new Error("over-limit pay should have been refused");
  const blockedBody = parseTool(blocked);
  if (blockedBody.code !== "NeedsApproval") {
    throw new Error(`expected NeedsApproval, got ${blockedBody.code || blockedBody.text}`);
  }
  steps.push({
    title: "pay above the per-payment max",
    actor: "MCP client → MCP server → Leash.pay simulation",
    tool: "pay",
    input: overInput,
    ok: false,
    note: "The contract returns NeedsApproval. The transaction is not submitted, and funds do not move.",
    output: sanitize(blockedBody),
  });

  const requestInput = { amount: SANDBOX_POLICY.overLimit };
  const requestedResult = await client.callTool({ name: "request_approval", arguments: requestInput });
  show("request_approval", requestedResult);
  if (requestedResult.isError) throw new Error("request_approval failed");
  const requested = parseTool(requestedResult);
  steps.push({
    title: "request_approval",
    actor: "MCP client → MCP server → Leash.request_payment signed by the agent key",
    tool: "request_approval",
    input: requestInput,
    ok: true,
    hash: requested.hash,
    note: "Funds stay in the wallet until the owner approves.",
    output: sanitize(requested),
  });

  const approved = await approveSandbox(record, requested.request_id);
  console.log(`\n[owner approve]\n${approved.hash}`);
  steps.push({
    title: "Owner approve",
    actor: "Demo client holding the owner key. The MCP server never receives this key.",
    input: { id: requested.request_id },
    ok: true,
    hash: approved.hash,
    note: "approve checks the session, allowlist, and daily cap, then transfers the requested amount.",
    output: sanitize({ hash: approved.hash, explorer: explorer(approved.hash), request_id: requested.request_id }),
  });

  const afterResult = await client.callTool({ name: "get_budget", arguments: {} });
  show("get_budget after settle", afterResult);
  if (afterResult.isError) throw new Error("get_budget after settle failed");
  steps.push({
    title: "get_budget after settlement",
    actor: "MCP client → MCP server → Soroban RPC simulate get_budget",
    tool: "get_budget",
    input: {},
    ok: true,
    output: sanitize(parseTool(afterResult)),
  });

  const listResult = await client.callTool({ name: "list_payments", arguments: { limit: 8 } });
  show("list_payments", listResult);
  if (listResult.isError) throw new Error("list_payments failed");
  steps.push({
    title: "list_payments",
    actor: "MCP client → MCP server → Soroban RPC getEvents",
    tool: "list_payments",
    input: { limit: 8 },
    ok: true,
    output: sanitize(parseTool(listResult)),
  });

  const trace = sanitize({
    recordedAt: new Date().toISOString(),
    client: "leash-demo-agent",
    contract: record.contractId,
    asset: "testnet XLM via native SAC",
    policy: {
      dailyCap: SANDBOX_POLICY.dailyCap,
      perTxMax: SANDBOX_POLICY.perTxMax,
    },
    setup: [
      ...(record.setup || []),
      { label: "Grant agent session", hash: grant.hash },
    ],
    steps,
  });

  const markdown = renderTrace(trace);
  if (/\bS[A-Z2-7]{55}\b/.test(markdown)) throw new Error("trace still contains a secret key");
  fs.mkdirSync(path.dirname(TRACE_PATH), { recursive: true });
  fs.writeFileSync(TRACE_PATH, markdown);
  console.error(`wrote ${TRACE_PATH}`);
} finally {
  await client.close().catch(() => {});
  api.kill("SIGTERM");
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log("\nMCP_DEMO_OK", record.contractId);
