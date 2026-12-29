import http from "node:http";
import { StrKey, scValToNative, xdr } from "@stellar/stellar-sdk";
import { loadDeployment } from "../lib/leash.mjs";
import { withRpcRetry } from "../lib/rpc-retry.mjs";

const PORT = Number(process.env.LEASH_API_PORT || 4021);
const deployment = loadDeployment();
const PRICE = deployment.policy.pricePerRequest;
const PAY_TO = deployment.accounts.merchant;
const ASSET = deployment.asset.sac;
const ASSET_CODE = deployment.asset?.code || "asset";
const LEASH = deployment.contracts.leash;
const usedPayments = new Set();

function paymentRequired(resource) {
  return {
    x402Version: 2,
    error: "PAYMENT-REQUIRED",
    accepts: [
      {
        scheme: "exact",
        network: "stellar:testnet",
        amount: PRICE,
        asset: ASSET,
        payTo: PAY_TO,
        maxTimeoutSeconds: 60,
        extra: {
          areFeesSponsored: false,
          leash: LEASH,
          settlement: "leash.pay",
          note: `Pay by invoking Leash.pay from the agent session. This seller verifies the on-chain ${ASSET_CODE} transfer. It is an x402-style HTTP 402 flow, not a Coinbase or OpenZeppelin facilitator settlement.`,
        },
      },
    ],
    resource,
  };
}

function contractIdOf(event) {
  const raw = event.contractId;
  if (!raw) return null;
  if (typeof raw === "string") return raw;
  const bytes = raw.value || raw;
  return StrKey.encodeContract(Buffer.from(bytes));
}

async function verifyPayment(txHash) {
  if (!txHash) return { ok: false, reason: "missing payment" };
  if (usedPayments.has(txHash)) return { ok: false, reason: "payment already used" };

  const json = await withRpcRetry(async () => {
    const res = await fetch(deployment.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTransaction",
        params: { hash: txHash },
      }),
    });
    if (res.status === 429 || res.status >= 500) {
      throw new Error(`RPC getTransaction failed with HTTP ${res.status}`);
    }
    return res.json();
  }, { label: "api getTransaction" });
  const result = json.result;
  if (!result || result.status !== "SUCCESS") {
    return { ok: false, reason: "transaction not successful" };
  }

  const groups = result.events?.contractEventsXdr || [];
  for (const group of groups) {
    for (const item of group) {
      try {
        const ev = xdr.ContractEvent.fromXDR(item, "base64");
        const contractId = contractIdOf(ev);
        const v0 = ev.body.v0;
        const topics = v0.topics.map((t) => scValToNative(t));
        const data = scValToNative(v0.data);
        const topic0 = topics[0];
        if (
          contractId === ASSET &&
          topic0 === "transfer" &&
          topics[1] === LEASH &&
          topics[2] === PAY_TO
        ) {
          const amount =
            data && typeof data === "object" && "amount" in data
              ? BigInt(data.amount)
              : BigInt(data);
          if (amount >= BigInt(PRICE)) {
            usedPayments.add(txHash);
            return { ok: true, amount: amount.toString(), txHash };
          }
        }
      } catch {
        // Keep scanning remaining events.
      }
    }
  }
  return { ok: false, reason: "no matching USDC transfer from Leash to merchant" };
}

function weatherFor(city) {
  const seed = [...city.toLowerCase()].reduce((a, c) => a + c.charCodeAt(0), 0);
  const conditions = ["clear", "breezy", "overcast", "light rain"][seed % 4];
  return {
    city,
    temperatureC: 12 + (seed % 16),
    conditions,
    source: "Leash demo weather (paid)",
    paidWith: `${ASSET_CODE} on Stellar testnet via Leash`,
  };
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type, payment-signature, x-payment",
    ...headers,
  });
  res.end(JSON.stringify(body, null, 2));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type, payment-signature, x-payment",
      "access-control-allow-methods": "GET,OPTIONS",
    });
    res.end();
    return;
  }

  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname === "/health") {
    send(res, 200, { ok: true, leash: LEASH, payTo: PAY_TO, price: PRICE });
    return;
  }

  if (url.pathname === "/weather" && req.method === "GET") {
    const city = url.searchParams.get("city") || "Lisbon";
    const proof = req.headers["payment-signature"] || req.headers["x-payment"];
    if (!proof) {
      const required = paymentRequired(`${url.pathname}?city=${city}`);
      send(res, 402, required, {
        "payment-required": Buffer.from(JSON.stringify(required)).toString("base64"),
      });
      return;
    }
    let txHash = String(proof);
    try {
      const parsed = JSON.parse(Buffer.from(txHash, "base64").toString("utf8"));
      txHash = parsed.txHash || parsed.transaction || txHash;
    } catch {
      // raw hash
    }
    try {
      const verified = await verifyPayment(txHash);
      if (!verified.ok) {
        send(res, 402, { ...paymentRequired(url.pathname), reason: verified.reason });
        return;
      }
      send(res, 200, weatherFor(city), {
        "payment-response": Buffer.from(JSON.stringify(verified)).toString("base64"),
      });
    } catch (err) {
      send(res, 500, { error: String(err.message || err) });
    }
    return;
  }

  send(res, 404, { error: "not found" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Leash x402 weather API on http://127.0.0.1:${PORT}/weather`);
});
