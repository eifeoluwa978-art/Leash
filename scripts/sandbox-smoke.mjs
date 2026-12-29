#!/usr/bin/env node
/**
 * Testnet smoke for the public Try-it-yourself sandbox.
 * Creates ephemeral Friendbot accounts, deploys a fresh Leash instance from the
 * published WASM hash, then grant / pay / over-limit / approve / revoke.
 * Does not touch the showcase deployment in deployments/testnet.json.
 */
import {
  approveSandbox,
  createSandbox,
  explainFailure,
  grantSandbox,
  paySandbox,
  requestSandbox,
  revokeSandbox,
  SANDBOX_POLICY,
} from "../dashboard/src/sandbox-core.js";

function log(step, extra = "") {
  console.log(`${step}${extra ? ` ${extra}` : ""}`);
}

const record = await createSandbox((message) => log("setup", message));
log("deployed", record.contractId);

const grant = await grantSandbox(record);
log("grant", grant.hash);

const pay = await paySandbox(record);
log("pay", pay.hash);

try {
  await paySandbox(record, SANDBOX_POLICY.overLimit);
  throw new Error("over-limit pay should have been blocked");
} catch (err) {
  if (String(err.message || err).includes("should have been blocked")) throw err;
  log("blocked", explainFailure(err));
}

const requested = await requestSandbox(record);
log("request", `${requested.hash} id=${requested.result}`);

const approved = await approveSandbox(record, requested.result);
log("approve", approved.hash);

const revoked = await revokeSandbox(record);
log("revoke", revoked.hash);

try {
  await paySandbox(record);
  throw new Error("pay after revoke should have been blocked");
} catch (err) {
  if (String(err.message || err).includes("should have been blocked")) throw err;
  log("blocked", explainFailure(err));
}

log("SANDBOX_SMOKE_OK", record.contractId);
