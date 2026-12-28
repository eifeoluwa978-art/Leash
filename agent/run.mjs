import {
  addr,
  i128,
  invoke,
  loadDeployment,
  loadSecret,
  simulateView,
  formatUsdc,
} from "../lib/leash.mjs";

const API = process.env.LEASH_API_URL || "http://127.0.0.1:4021";
const city = process.argv[2] || "Lisbon";

function log(step, detail) {
  console.log(`\n[${step}] ${detail}`);
}

async function main() {
  const deployment = loadDeployment();
  const agentSecret = loadSecret("agent");
  if (!agentSecret) {
    throw new Error("Set LEASH_AGENT_SECRET or create .demo/agent.secret");
  }

  const budget = await simulateView("get_budget");
  log("budget", `${formatUsdc(budget.remaining_today)} USDC left today; wallet ${formatUsdc(budget.balance)} USDC`);
  if (!budget.active) throw new Error("agent session is not active");

  log("request", `GET ${API}/weather?city=${city}`);
  const first = await fetch(`${API}/weather?city=${encodeURIComponent(city)}`);
  if (first.status !== 402) {
    throw new Error(`expected 402, got ${first.status}: ${await first.text()}`);
  }
  const required = await first.json();
  const offer = required.accepts[0];
  log("402", `price ${formatUsdc(offer.amount)} USDC to ${offer.payTo}`);

  const price = BigInt(offer.amount);
  const perTx = BigInt(budget.per_tx_max);
  if (price > perTx) {
    log("policy", "price exceeds per-payment max; opening owner approval request");
    const requested = await invoke(
      "request_payment",
      [addr(offer.payTo), i128(price)],
      agentSecret,
      deployment,
    );
    console.log(JSON.stringify({ status: "pending_approval", ...requested }, null, 2));
    return;
  }

  log("pay", "agent session key calls Leash.pay within the daily cap and allowlist");
  const paid = await invoke(
    "pay",
    [addr(offer.payTo), i128(price)],
    agentSecret,
    deployment,
  );
  log("settled", `${paid.hash}`);
  console.log(`https://stellar.expert/explorer/testnet/tx/${paid.hash}`);

  const second = await fetch(`${API}/weather?city=${encodeURIComponent(city)}`, {
    headers: { "payment-signature": paid.hash },
  });
  const body = await second.json();
  if (second.status !== 200) {
    throw new Error(`paid request failed: ${second.status} ${JSON.stringify(body)}`);
  }
  log("weather", JSON.stringify(body, null, 2));

  const after = await simulateView("get_budget");
  log("budget", `${formatUsdc(after.remaining_today)} USDC left today`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
