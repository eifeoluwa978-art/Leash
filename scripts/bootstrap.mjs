#!/usr/bin/env node
/**
 * Create a fresh testnet Leash deployment for a local demo.
 * Requires the Stellar CLI (`stellar`) and network access to Friendbot, Horizon, and Soroban RPC.
 * Writes secrets under .demo/ (gitignored) and .demo/deployment.json.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { ROOT } from "../lib/leash.mjs";

const USDC = "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const demo = path.join(ROOT, ".demo");

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: opts.stdio || "pipe",
  });
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")}\n${res.stderr || res.stdout}`);
  }
  return (res.stdout || "").trim();
}

function ensureKey(alias) {
  const secretFile = path.join(demo, `${alias.replace("leash-", "")}.secret`);
  fs.mkdirSync(demo, { recursive: true });
  if (!fs.existsSync(secretFile)) {
    run("stellar", ["keys", "generate", alias, "--network", "testnet", "--fund", "--overwrite"]);
    const secret = run("stellar", ["keys", "secret", alias]);
    fs.writeFileSync(secretFile, secret + "\n", { mode: 0o600 });
  } else {
    const secret = fs.readFileSync(secretFile, "utf8").trim();
    const kp = Keypair.fromSecret(secret);
    run("stellar", ["keys", "add", alias, "--secret-key", "--overwrite"], {
      // stellar keys add reads the secret from stdin in some versions; fall back below
    });
    // Prefer importing via environment-free path: write identity by funding check.
    try {
      run("stellar", ["keys", "address", alias]);
    } catch {
      fs.writeFileSync(
        path.join(process.env.HOME || "", ".config/stellar/identity", `${alias}.toml`),
        `secret_key = "${secret}"\n`,
      );
    }
    // Fund if the account is missing.
    spawnSync("stellar", ["keys", "fund", alias, "--network", "testnet"], { cwd: ROOT });
    void kp;
  }
  return {
    secret: fs.readFileSync(secretFile, "utf8").trim(),
    address: Keypair.fromSecret(fs.readFileSync(secretFile, "utf8").trim()).publicKey(),
  };
}

function ensureKeySimple(role) {
  fs.mkdirSync(demo, { recursive: true });
  const secretFile = path.join(demo, `${role}.secret`);
  const alias = `leash-${role}`;
  if (!fs.existsSync(secretFile)) {
    console.log(`Creating and funding ${alias}...`);
    const gen = spawnSync(
      "stellar",
      ["keys", "generate", alias, "--network", "testnet", "--fund", "--overwrite"],
      { cwd: ROOT, encoding: "utf8" },
    );
    if (gen.status !== 0) throw new Error(gen.stderr || gen.stdout);
    const secret = run("stellar", ["keys", "secret", alias]);
    fs.writeFileSync(secretFile, secret + "\n", { mode: 0o600 });
  }
  const secret = fs.readFileSync(secretFile, "utf8").trim();
  const address = Keypair.fromSecret(secret).publicKey();
  // Make sure the CLI identity exists for invoke commands.
  const add = spawnSync("stellar", ["keys", "generate", alias, "--overwrite"], {
    cwd: ROOT,
    encoding: "utf8",
    input: "",
  });
  void add;
  // Import secret into CLI identity store.
  const home = process.env.HOME || "/home/ubuntu";
  const idDir = path.join(home, ".config/stellar/identity");
  fs.mkdirSync(idDir, { recursive: true });
  fs.writeFileSync(path.join(idDir, `${alias}.toml`), `secret_key = "${secret}"\n`);
  spawnSync("stellar", ["keys", "fund", alias, "--network", "testnet"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return { secret, address, alias };
}

async function horizonAccount(address) {
  const res = await fetch(`https://horizon-testnet.stellar.org/accounts/${address}`);
  if (!res.ok) return null;
  return res.json();
}

function hasUsdc(account) {
  return (account?.balances || []).some(
    (b) => b.asset_code === "USDC" && b.asset_issuer === "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  );
}

function usdcBalance(account) {
  const row = (account?.balances || []).find(
    (b) => b.asset_code === "USDC" && b.asset_issuer === "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  );
  return row ? Number(row.balance) : 0;
}

async function main() {
  if (spawnSync("stellar", ["--version"], { encoding: "utf8" }).status !== 0) {
    throw new Error("stellar CLI is required. See https://developers.stellar.org/docs/tools/cli/install-cli");
  }

  const owner = ensureKeySimple("owner");
  const agent = ensureKeySimple("agent");
  const merchant = ensureKeySimple("merchant");

  for (const who of [owner, merchant]) {
    const acct = await horizonAccount(who.address);
    if (!hasUsdc(acct)) {
      console.log(`Opening USDC trustline for ${who.alias}...`);
      run("stellar", [
        "tx", "new", "change-trust",
        "--source-account", who.alias,
        "--line", USDC,
        "--network", "testnet",
        "--inclusion-fee", "10000",
      ]);
    }
  }

  let ownerAcct = await horizonAccount(owner.address);
  if (usdcBalance(ownerAcct) < 5) {
    console.log("Buying 10 testnet USDC on the DEX...");
    run("stellar", [
      "tx", "new", "path-payment-strict-receive",
      "--source-account", owner.alias,
      "--send-asset", "native",
      "--send-max", "800000000",
      "--destination", owner.address,
      "--dest-asset", USDC,
      "--dest-amount", "100000000",
      "--network", "testnet",
      "--inclusion-fee", "10000",
    ]);
  }

  console.log("Building contract...");
  run("stellar", ["contract", "build", "--package", "leash"], { stdio: "inherit" });

  const ownerKey = Buffer.from(StrKey.decodeEd25519PublicKey(owner.address)).toString("hex");
  const agentKey = Buffer.from(StrKey.decodeEd25519PublicKey(agent.address)).toString("hex");

  console.log("Deploying Leash...");
  const deployOut = run("stellar", [
    "contract", "deploy",
    "--wasm", "target/wasm32v1-none/release/leash.wasm",
    "--source-account", owner.alias,
    "--network", "testnet",
    "--",
    "--owner", owner.address,
    "--owner_key", ownerKey,
    "--token", USDC_SAC,
  ]);
  const contractId = deployOut.split(/\s+/).filter((x) => x.startsWith("C")).pop();
  if (!contractId) throw new Error(`could not parse contract id from:\n${deployOut}`);
  console.log("Deployed", contractId);

  run("stellar", [
    "contract", "invoke",
    "--id", contractId,
    "--source-account", owner.alias,
    "--network", "testnet",
    "--",
    "deposit", "--from", owner.address, "--amount", "50000000",
  ]);

  const expiry = Math.floor(Date.now() / 1000) + 14 * 86400;
  run("stellar", [
    "contract", "invoke",
    "--id", contractId,
    "--source-account", owner.alias,
    "--network", "testnet",
    "--",
    "grant",
    "--agent", agent.address,
    "--agent_key", agentKey,
    "--daily_cap", "100000000",
    "--per_tx_max", "10000000",
    "--expiry", String(expiry),
    "--recipients", JSON.stringify([merchant.address]),
  ]);

  const deployment = {
    network: "testnet",
    networkPassphrase: "Test SDF Network ; September 2015",
    rpcUrl: "https://soroban-testnet.stellar.org",
    horizonUrl: "https://horizon-testnet.stellar.org",
    asset: {
      code: "USDC",
      kind: "circle-testnet-usdc",
      issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      sac: USDC_SAC,
      decimals: 7,
    },
    contracts: { leash: contractId },
    accounts: {
      owner: owner.address,
      agent: agent.address,
      merchant: merchant.address,
    },
    policy: {
      dailyCap: "100000000",
      perTxMax: "10000000",
      pricePerRequest: "1000000",
    },
    transactions: {},
  };
  fs.writeFileSync(path.join(demo, "deployment.json"), JSON.stringify(deployment, null, 2));
  console.log("Wrote .demo/deployment.json");
  console.log("Next: npm run demo");
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
