import {
  BASE_FEE,
  Contract,
  Networks,
  TransactionBuilder,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { withRpcRetry } from "./sandbox-core.js";

const RPC = "https://soroban-testnet.stellar.org";

function jsonSafe(value) {
  return JSON.parse(
    JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
}

export async function loadDeployment() {
  const res = await fetch("/testnet.json");
  if (!res.ok) throw new Error("missing testnet.json");
  return res.json();
}

async function simulateView(deployment, method) {
  const server = new rpc.Server(deployment.rpcUrl || RPC);
  const account = await withRpcRetry(() => server.getAccount(deployment.accounts.owner));
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(deployment.contracts.leash).call(method))
    .setTimeout(30)
    .build();
  const sim = await withRpcRetry(() => server.simulateTransaction(tx));
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(sim.error || `simulate ${method} failed`);
  }
  return jsonSafe(scValToNative(sim.result.retval));
}

async function recentEvents(deployment) {
  const server = new rpc.Server(deployment.rpcUrl || RPC);
  const latest = await withRpcRetry(() => server.getLatestLedger());
  const page = await withRpcRetry(() =>
    server.getEvents({
      startLedger: Math.max(1, latest.sequence - 8000),
      filters: [{ type: "contract", contractIds: [deployment.contracts.leash] }],
      limit: 40,
    }),
  );
  return (page.events || [])
    .map((event) => {
      const topics = (event.topic || []).map((t) => {
        try {
          return scValToNative(t);
        } catch {
          return String(t);
        }
      });
      let value = null;
      try {
        value = jsonSafe(scValToNative(event.value));
      } catch {
        value = null;
      }
      return {
        id: event.id,
        ledger: event.ledger,
        closedAt: event.ledgerClosedAt || null,
        txHash: event.txHash,
        topics: jsonSafe(topics),
        value,
      };
    })
    .reverse();
}

export async function readChainState(deployment) {
  const resolved = deployment || (await loadDeployment());
  const [budget, session, pending, allowlist, events] = await Promise.all([
    simulateView(resolved, "get_budget"),
    simulateView(resolved, "get_session").catch(() => null),
    simulateView(resolved, "get_pending"),
    simulateView(resolved, "get_allowlist"),
    recentEvents(resolved),
  ]);
  return {
    budget,
    session,
    pending,
    allowlist,
    events,
    deployment: resolved,
    writable: false,
  };
}

// The local demo server exposes /api/state. The published dashboard is static
// and has no such route, so a missing endpoint is remembered and not polled again.
let localApiMissing = false;

function canUseLocalApi() {
  if (localApiMissing || typeof location === "undefined") return false;
  return location.hostname === "127.0.0.1" || location.hostname === "localhost";
}

export async function readState() {
  if (canUseLocalApi()) {
    try {
      const res = await fetch("/api/state");
      const type = res.headers.get("content-type") || "";
      if (res.ok && type.includes("application/json")) return res.json();
      if (res.status === 404 || !type.includes("application/json")) localApiMissing = true;
    } catch {
      // Local server is not running. Read the public testnet state instead.
    }
  }
  return readChainState();
}

export async function postAction(path, body) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body || {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `request failed (${res.status})`);
  return json;
}

export function usdc(stroops) {
  return (Number(stroops || 0) / 1e7).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  });
}

export function assetCode(deployment) {
  return deployment?.asset?.code || "USDC";
}

export function short(id) {
  if (!id) return "";
  return `${id.slice(0, 4)}…${id.slice(-4)}`;
}

export function explorerTx(hash) {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}

export function explorerContract(id) {
  return `https://stellar.expert/explorer/testnet/contract/${id}`;
}

export function explorerAccount(id) {
  return `https://stellar.expert/explorer/testnet/account/${id}`;
}
