#!/usr/bin/env node
/**
 * Leash MCP server.
 *
 * An MCP client can read the allowance and ask the agent key to pay.
 * The contract enforces the daily cap, per-payment max, allowlist, expiry,
 * and revoke. This process never loads the owner key, so it cannot approve,
 * reject, grant, or revoke.
 *
 * stdout is reserved for MCP JSON-RPC. Diagnostics go to stderr.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  addr,
  formatUsdc,
  i128,
  invoke,
  loadDeployment,
  loadSecret,
  recentEvents,
  simulateView,
} from "../lib/leash.mjs";
import { classifyToolError } from "../lib/tool-errors.mjs";

function text(value) {
  return {
    content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
  };
}

function fail(err) {
  const classified = classifyToolError(err);
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(classified, null, 2) }],
  };
}

function stroops(amount) {
  if (!/^[0-9]+$/.test(String(amount))) {
    throw new Error("amount must be an integer stroop string, 7 decimal places");
  }
  const value = BigInt(amount);
  if (value <= 0n) throw new Error("amount must be positive");
  return value.toString();
}

function recipient(to, deployment) {
  return to || deployment.accounts.merchant;
}

const server = new McpServer({
  name: "leash",
  version: "0.1.0",
});

server.registerTool(
  "get_budget",
  {
    title: "Get budget",
    description:
      "Read the Leash wallet balance, daily cap, amount spent today, amount left today, per-payment max, and whether the agent session is active.",
    inputSchema: {},
  },
  async () => {
    try {
      const deployment = loadDeployment();
      const budget = await simulateView("get_budget", [], deployment);
      return text({
        contract: deployment.contracts.leash,
        asset: deployment.asset?.code || "USDC",
        budget,
        remaining_today_display: formatUsdc(budget.remaining_today),
      });
    } catch (err) {
      return fail(err);
    }
  },
);

server.registerTool(
  "pay",
  {
    title: "Pay",
    description:
      "Ask the agent session to pay an allowlisted recipient. Amount is in stroops (1 USDC = 10000000). The contract rejects payments above the per-payment max, outside the allowlist, over the daily cap, or after revoke.",
    inputSchema: {
      to: z.string().optional().describe("Recipient address. Defaults to the deployment merchant."),
      amount: z.string().describe("Amount in stroops, as an integer string."),
    },
  },
  async ({ to, amount }) => {
    try {
      const deployment = loadDeployment();
      const secret = loadSecret("agent");
      if (!secret) throw new Error("agent secret is not configured");
      const dest = recipient(to, deployment);
      const result = await invoke("pay", [addr(dest), i128(stroops(amount))], secret, deployment);
      return text({
        hash: result.hash,
        explorer: `https://stellar.expert/explorer/testnet/tx/${result.hash}`,
        to: dest,
        amount: stroops(amount),
      });
    } catch (err) {
      return fail(err);
    }
  },
);

server.registerTool(
  "request_approval",
  {
    title: "Request approval",
    description:
      "Open an owner approval request for a payment above the per-payment max. Funds do not move until the owner approves. The recipient must still be allowlisted.",
    inputSchema: {
      to: z.string().optional().describe("Recipient address. Defaults to the deployment merchant."),
      amount: z.string().describe("Amount in stroops, as an integer string."),
    },
  },
  async ({ to, amount }) => {
    try {
      const deployment = loadDeployment();
      const secret = loadSecret("agent");
      if (!secret) throw new Error("agent secret is not configured");
      const dest = recipient(to, deployment);
      const result = await invoke(
        "request_payment",
        [addr(dest), i128(stroops(amount))],
        secret,
        deployment,
      );
      return text({
        hash: result.hash,
        request_id: result.result,
        explorer: `https://stellar.expert/explorer/testnet/tx/${result.hash}`,
        to: dest,
        amount: stroops(amount),
      });
    } catch (err) {
      return fail(err);
    }
  },
);

server.registerTool(
  "list_payments",
  {
    title: "List payments",
    description:
      "List recent Leash payment events: paid, requested, approved, and rejected. Each item includes the Stellar transaction hash.",
    inputSchema: {
      limit: z.number().int().min(1).max(40).optional().describe("Maximum events to return. Default 12."),
    },
  },
  async ({ limit }) => {
    try {
      const deployment = loadDeployment();
      const events = await recentEvents(deployment);
      const wanted = new Set(["paid", "requested", "approved", "rejected"]);
      const payments = events
        .filter((event) => {
          const topic = event.topics?.[0];
          const label = typeof topic === "string" ? topic : topic && typeof topic === "object" ? Object.keys(topic)[0] : "";
          return wanted.has(label);
        })
        .slice(0, limit || 12)
        .map((event) => ({
          kind: typeof event.topics?.[0] === "string" ? event.topics[0] : Object.keys(event.topics?.[0] || {})[0],
          txHash: event.txHash,
          explorer: `https://stellar.expert/explorer/testnet/tx/${event.txHash}`,
          ledger: event.ledger,
          value: event.value,
        }));
      return text({ contract: deployment.contracts.leash, payments });
    } catch (err) {
      return fail(err);
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("Leash MCP server ready on stdio");
