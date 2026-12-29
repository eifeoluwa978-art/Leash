import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { withRpcRetry } from "./rpc-retry.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, "..");

export function loadDeployment() {
  if (process.env.LEASH_DEPLOYMENT) {
    return JSON.parse(fs.readFileSync(process.env.LEASH_DEPLOYMENT, "utf8"));
  }
  const local = path.join(ROOT, ".demo", "deployment.json");
  const file = fs.existsSync(local)
    ? local
    : path.join(ROOT, "deployments", "testnet.json");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function loadSecret(name) {
  const envName = {
    owner: "LEASH_OWNER_SECRET",
    agent: "LEASH_AGENT_SECRET",
    merchant: "LEASH_MERCHANT_SECRET",
  }[name];
  if (envName && process.env[envName]) return process.env[envName].trim();
  const file = path.join(ROOT, ".demo", `${name}.secret`);
  if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").trim();
  return null;
}

export function serverFor(deployment = loadDeployment()) {
  return new rpc.Server(deployment.rpcUrl);
}

function jsonSafe(value) {
  return JSON.parse(
    JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
  );
}

export async function simulateView(method, args = [], deployment = loadDeployment()) {
  const server = serverFor(deployment);
  const source = deployment.accounts.owner;
  const account = await withRpcRetry(() => server.getAccount(source), { label: `getAccount ${method}` });
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: deployment.networkPassphrase || Networks.TESTNET,
  })
    .addOperation(new Contract(deployment.contracts.leash).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await withRpcRetry(() => server.simulateTransaction(tx), { label: `simulate ${method}` });
  if (!rpc.Api.isSimulationSuccess(sim)) {
    throw new Error(`simulate ${method} failed: ${sim.error || "unknown"}`);
  }
  return jsonSafe(scValToNative(sim.result.retval));
}

export async function invoke(method, args, secret, deployment = loadDeployment()) {
  if (!secret) throw new Error(`missing secret for ${method}`);
  const server = serverFor(deployment);
  const keypair = Keypair.fromSecret(secret);
  const account = await withRpcRetry(() => server.getAccount(keypair.publicKey()), {
    label: `getAccount ${method}`,
  });
  const built = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: deployment.networkPassphrase || Networks.TESTNET,
  })
    .addOperation(new Contract(deployment.contracts.leash).call(method, ...args))
    .setTimeout(60)
    .build();
  const prepared = await withRpcRetry(() => server.prepareTransaction(built), {
    label: `prepare ${method}`,
  });
  prepared.sign(keypair);
  // Resubmitting the same signed transaction is safe: the hash does not change.
  const sent = await withRpcRetry(() => server.sendTransaction(prepared), {
    label: `send ${method}`,
  });
  if (sent.status === "ERROR") {
    throw new Error(`submit ${method} failed: ${JSON.stringify(sent.errorResult || sent)}`);
  }
  const hash = sent.hash;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const got = await withRpcRetry(() => server.getTransaction(hash), {
      label: `getTransaction ${method}`,
    });
    if (got.status === "SUCCESS") {
      return {
        hash,
        result: got.returnValue ? jsonSafe(scValToNative(got.returnValue)) : null,
      };
    }
    if (got.status === "FAILED") {
      throw new Error(`transaction ${hash} failed`);
    }
  }
  throw new Error(`timeout waiting for ${hash}`);
}

export function addr(value) {
  return new Address(value).toScVal();
}

export function i128(value) {
  return nativeToScVal(BigInt(value), { type: "i128" });
}

export function u64(value) {
  return nativeToScVal(BigInt(value), { type: "u64" });
}

export function u32(value) {
  return nativeToScVal(Number(value), { type: "u32" });
}

export async function readState(deployment = loadDeployment()) {
  const [budget, session, pending, allowlist] = await Promise.all([
    simulateView("get_budget", [], deployment),
    simulateView("get_session", [], deployment).catch(() => null),
    simulateView("get_pending", [], deployment),
    simulateView("get_allowlist", [], deployment),
  ]);
  const events = await recentEvents(deployment);
  return { budget, session, pending, allowlist, events, deployment };
}

export async function recentEvents(deployment = loadDeployment()) {
  const server = serverFor(deployment);
  const latest = await withRpcRetry(() => server.getLatestLedger(), { label: "getLatestLedger" });
  const startLedger = Math.max(1, latest.sequence - 8000);
  const page = await withRpcRetry(
    () =>
      server.getEvents({
        startLedger,
        filters: [
          {
            type: "contract",
            contractIds: [deployment.contracts.leash],
          },
        ],
        limit: 40,
      }),
    { label: "getEvents" },
  );
  return (page.events || []).map((event) => {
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
  }).reverse();
}

export function formatUsdc(stroops) {
  const n = Number(stroops) / 1e7;
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 7 });
}
