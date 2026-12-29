import {
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const WASM_HASH = "16d4ae2e4d642a7ee86ef7b03faa4c33ff084e942af65b511d6f3a70ef574139";

export const SANDBOX_POLICY = {
  deposit: "200000000",
  dailyCap: "100000000",
  perTxMax: "10000000",
  payAmount: "5000000",
  overLimit: "25000000",
};

const ERRORS = {
  4: "Revoked",
  5: "Expired",
  6: "NotAllowlisted",
  7: "DailyCapExceeded",
  8: "NeedsApproval",
  13: "SessionActive",
};

const TRANSIENT_RPC =
  /timeout|timed out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|fetch failed|network|socket hang up|429|502|503|504/i;

function isTransientRpcError(err) {
  const message = String(err?.message || err || "");
  if (/Error\(Contract,\s*#\d+\)/.test(message)) return false;
  return TRANSIENT_RPC.test(message);
}

export async function withRpcRetry(fn, attempts = 4, baseMs = 400) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (!isTransientRpcError(err) || attempt === attempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, baseMs * 2 ** (attempt - 1)));
    }
  }
  throw last;
}

export function nativeSacId() {
  return Asset.native().contractId(Networks.TESTNET);
}

export function explainFailure(err) {
  const message = String(err?.message || err);
  const match = message.match(/Error\(Contract,\s*#(\d+)\)/);
  if (match) {
    const code = Number(match[1]);
    const name = ERRORS[code] || `ContractError${code}`;
    if (code === 8) {
      return `Blocked on chain: ${name}. This payment is above the per-payment max, so the agent must ask the owner.`;
    }
    if (code === 4) {
      return `Blocked on chain: ${name}. The owner revoked the session, so the agent cannot pay.`;
    }
    return `Blocked on chain: ${name}.`;
  }
  return message;
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function addr(value) {
  return new Address(value).toScVal();
}

function i128(value) {
  return nativeToScVal(BigInt(value), { type: "i128" });
}

function u64(value) {
  return nativeToScVal(BigInt(value), { type: "u64" });
}

function server() {
  return new rpc.Server(RPC_URL);
}

async function friendbot(address, onProgress, label) {
  let last = "";
  for (let attempt = 1; attempt <= 6; attempt++) {
    onProgress?.(`${label}: asking Friendbot (attempt ${attempt}/6)`);
    try {
      const res = await fetch(`${FRIENDBOT_URL}/?addr=${encodeURIComponent(address)}`);
      const text = await res.text();
      if (res.ok) return;
      last = `Friendbot returned ${res.status}`;
      if (text.includes("createAccountAlreadyExist") || text.includes("already funded")) return;
    } catch (err) {
      last = String(err.message || err);
    }
    onProgress?.(`${label}: Friendbot is slow. Waiting, then retrying.`);
    await new Promise((resolve) => setTimeout(resolve, 1200 * attempt));
  }
  const err = new Error(
    `${label}: Friendbot did not fund the account. ${last} Wait a minute and start the sandbox again.`,
  );
  err.code = "FRIENDBOT_SLOW";
  throw err;
}

async function submit(secret, operation) {
  const keypair = Keypair.fromSecret(secret);
  const rpcServer = server();
  const account = await withRpcRetry(() => rpcServer.getAccount(keypair.publicKey()));
  const built = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(operation)
    .setTimeout(90)
    .build();
  const prepared = await withRpcRetry(() => rpcServer.prepareTransaction(built));
  prepared.sign(keypair);
  const sent = await withRpcRetry(() => rpcServer.sendTransaction(prepared));
  if (sent.status === "ERROR") {
    throw new Error(`submit failed: ${JSON.stringify(sent.errorResult || sent)}`);
  }
  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const got = await withRpcRetry(() => rpcServer.getTransaction(sent.hash));
    if (got.status === "SUCCESS") {
      return {
        hash: sent.hash,
        result: got.returnValue ? scValToNative(got.returnValue) : null,
      };
    }
    if (got.status === "FAILED") {
      throw new Error(`transaction ${sent.hash} failed`);
    }
  }
  throw new Error(`timed out waiting for ${sent.hash}`);
}

export function publicSandbox(record) {
  return {
    network: "testnet",
    networkPassphrase: Networks.TESTNET,
    rpcUrl: RPC_URL,
    sandbox: true,
    asset: {
      code: "XLM",
      kind: "native-sac",
      sac: record.token,
      decimals: 7,
      note: "Sandbox spends testnet XLM through the native Stellar Asset Contract. The showcase deployment uses Circle USDC.",
    },
    contracts: {
      leash: record.contractId,
      wasmHash: WASM_HASH,
    },
    accounts: {
      owner: record.owner,
      agent: record.agent,
      merchant: record.merchant,
    },
    policy: { ...SANDBOX_POLICY },
    setup: record.setup || [],
  };
}

export async function createSandbox(onProgress) {
  const owner = Keypair.random();
  const agent = Keypair.random();
  const merchant = Keypair.random();
  const setup = [];

  await friendbot(owner.publicKey(), onProgress, "Owner");
  await friendbot(agent.publicKey(), onProgress, "Agent");
  await friendbot(merchant.publicKey(), onProgress, "Merchant");

  onProgress?.("Deploying a fresh Leash instance from the published WASM");
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const ownerKey = StrKey.decodeEd25519PublicKey(owner.publicKey());
  const deployed = await submit(
    owner.secret(),
    Operation.createCustomContract({
      address: Address.fromString(owner.publicKey()),
      wasmHash: hexToBytes(WASM_HASH),
      salt,
      constructorArgs: [
        addr(owner.publicKey()),
        nativeToScVal(ownerKey, { type: "bytes" }),
        addr(nativeSacId()),
      ],
    }),
  );
  const contractId =
    typeof deployed.result === "string"
      ? deployed.result
      : deployed.result?.toString?.() || "";
  if (!contractId.startsWith("C")) {
    throw new Error("deploy succeeded but the new contract id was missing");
  }
  setup.push({ label: "Deploy Leash", hash: deployed.hash });

  onProgress?.("Funding the new wallet with 20 testnet XLM");
  const funded = await submit(
    owner.secret(),
    new Contract(contractId).call("deposit", addr(owner.publicKey()), i128(SANDBOX_POLICY.deposit)),
  );
  setup.push({ label: "Fund wallet", hash: funded.hash });

  return {
    owner: owner.publicKey(),
    agent: agent.publicKey(),
    merchant: merchant.publicKey(),
    ownerSecret: owner.secret(),
    agentSecret: agent.secret(),
    contractId,
    token: nativeSacId(),
    setup,
  };
}

export async function grantSandbox(record) {
  const agentKey = StrKey.decodeEd25519PublicKey(record.agent);
  const expiry = Math.floor(Date.now() / 1000) + 2 * 86400;
  return submit(
    record.ownerSecret,
    new Contract(record.contractId).call(
      "grant",
      addr(record.agent),
      nativeToScVal(agentKey, { type: "bytes" }),
      i128(SANDBOX_POLICY.dailyCap),
      i128(SANDBOX_POLICY.perTxMax),
      u64(expiry),
      nativeToScVal([record.merchant], { type: "address" }),
    ),
  );
}

export async function paySandbox(record, amount = SANDBOX_POLICY.payAmount) {
  return submit(
    record.agentSecret,
    new Contract(record.contractId).call("pay", addr(record.merchant), i128(amount)),
  );
}

export async function requestSandbox(record, amount = SANDBOX_POLICY.overLimit) {
  return submit(
    record.agentSecret,
    new Contract(record.contractId).call("request_payment", addr(record.merchant), i128(amount)),
  );
}

export async function approveSandbox(record, id) {
  return submit(record.ownerSecret, new Contract(record.contractId).call("approve", u64(id)));
}

export async function rejectSandbox(record, id) {
  return submit(record.ownerSecret, new Contract(record.contractId).call("reject", u64(id)));
}

export async function revokeSandbox(record) {
  return submit(record.ownerSecret, new Contract(record.contractId).call("revoke"));
}
