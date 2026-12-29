# Leash

**Give an AI agent a leash, not the wallet.**

Leash is a Stellar smart account that lets a human owner fund a wallet with USDC and grant an AI agent a scoped, revocable spending session. The agent can pay allowlisted recipients inside a daily cap and a per-payment max. Anything larger becomes a pending request the owner approves or rejects. The owner can revoke the session immediately.

This repository is a submission for **Stellar Hacks: Full Orbit**.

- Live demo: https://leash-e2ac.apps.grok.bot
- Source: https://github.com/eifeoluwa978-art/leash
- Showcase contract: [`CDKE4OPJ6MMXM2QGGV4QMAXLVCTWJ3GHNNMVPY2OUUK7Y2XID2OCKVGV`](https://stellar.expert/explorer/testnet/contract/CDKE4OPJ6MMXM2QGGV4QMAXLVCTWJ3GHNNMVPY2OUUK7Y2XID2OCKVGV)
- Architecture: [ARCHITECTURE.md](ARCHITECTURE.md)
- Agent trace: [docs/agent-trace.md](docs/agent-trace.md)
- Devpost draft: [docs/DEVPOST.md](docs/DEVPOST.md)

## Run

```sh
./scripts/start.sh
```

That installs dependencies, builds the dashboard, starts the paid API on port 4021 and the dashboard on port 4173, and runs the agent once against the deployed testnet contract. Full instructions are in [How to run](#how-to-run).

## Features

- Soroban smart account with a daily cap, per-payment max, recipient allowlist, expiry, and instant revoke.
- Owner approval for payments above the per-payment max.
- Custom-account `__check_auth` so an agent key can authorize only policy-matching USDC transfers.
- x402-style paid API: the agent pays on chain, then retries with the transaction hash.
- Dashboard with a **Try it yourself** sandbox. A visitor needs no wallet. The page funds fresh testnet keys with Friendbot, deploys a new Leash instance from the published WASM, and walks through grant, pay, over-limit approval, and revoke, with a stellar.expert link for each transaction.
- MCP server so an agent can call `get_budget`, `pay`, `request_approval`, and `list_payments`. The server holds only the agent key. The contract still enforces the limits. Tool failures return typed codes, including `NeedsApproval`, `Revoked`, `OverDailyCap`, `NotAllowlisted`, and `Expired`. A recorded run is in [docs/agent-trace.md](docs/agent-trace.md).

## Who it is for

People and teams who want agents to buy APIs, data, or services without handing over a seed phrase or an unlimited balance. The owner keeps custody. The agent gets a budget.

## What runs on Stellar testnet

The live deployment uses **Circle USDC on Stellar testnet**, not a mock token.

| Item | Value |
| --- | --- |
| Network | Stellar testnet (Protocol 30) |
| USDC issuer | `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` |
| USDC SAC | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| Leash contract | [`CDKE4OPJ6MMXM2QGGV4QMAXLVCTWJ3GHNNMVPY2OUUK7Y2XID2OCKVGV`](https://stellar.expert/explorer/testnet/contract/CDKE4OPJ6MMXM2QGGV4QMAXLVCTWJ3GHNNMVPY2OUUK7Y2XID2OCKVGV) |
| Owner | [`GD2Q4DZDYXJNHZERVVK4VNR3XYTIFJF4VJLZDMB54B6IAJMISRVLGJR5`](https://stellar.expert/explorer/testnet/account/GD2Q4DZDYXJNHZERVVK4VNR3XYTIFJF4VJLZDMB54B6IAJMISRVLGJR5) |
| Agent | [`GD4HUVVMI452MFZOTXSNXD6QSZJMS4VIOITBXT2E2XJAVEJYJ4AVYQMN`](https://stellar.expert/explorer/testnet/account/GD4HUVVMI452MFZOTXSNXD6QSZJMS4VIOITBXT2E2XJAVEJYJ4AVYQMN) |
| Merchant / paid API | [`GDV6QR2CJXIPT2DGITHJZLAG7TYJKN7PZZWN7EH54UF6NYC6B6XFAUJW`](https://stellar.expert/explorer/testnet/account/GDV6QR2CJXIPT2DGITHJZLAG7TYJKN7PZZWN7EH54UF6NYC6B6XFAUJW) |

USDC was obtained by opening a trustline and buying on the testnet DEX with Friendbot XLM. Circle's public faucet is a browser form and was not required.

### Recorded transactions

| Step | Hash |
| --- | --- |
| Buy 25 USDC | [`7ca5b190c5b2533a945c671553c647282c2c24f596079722570ec293a46ec94b`](https://stellar.expert/explorer/testnet/tx/7ca5b190c5b2533a945c671553c647282c2c24f596079722570ec293a46ec94b) |
| Upload WASM | [`939aa6bb4c4672772f8eaf3015015279939d8704dcbdf4bb8cf6866d24044eb6`](https://stellar.expert/explorer/testnet/tx/939aa6bb4c4672772f8eaf3015015279939d8704dcbdf4bb8cf6866d24044eb6) |
| Deploy Leash | [`83346be567c351d18e82ce63114bd93f5e99e9d2facbc2a7ce35c3a15d64969b`](https://stellar.expert/explorer/testnet/tx/83346be567c351d18e82ce63114bd93f5e99e9d2facbc2a7ce35c3a15d64969b) |
| Fund wallet (20 USDC) | [`2d8e28925806ea70fa4fac2517ccd5aa99f5b329ced1674a2aabfbf5fc01794e`](https://stellar.expert/explorer/testnet/tx/2d8e28925806ea70fa4fac2517ccd5aa99f5b329ced1674a2aabfbf5fc01794e) |
| Grant agent session | [`639361b15dd8c55c013f7173ddb6aca045d2a014ab675dc579fe42343627da7c`](https://stellar.expert/explorer/testnet/tx/639361b15dd8c55c013f7173ddb6aca045d2a014ab675dc579fe42343627da7c) |
| Agent pay 0.5 USDC | [`763e8e52e83e9498a8621029bda81f7e84eb67586f1ee4bde242da0c397292be`](https://stellar.expert/explorer/testnet/tx/763e8e52e83e9498a8621029bda81f7e84eb67586f1ee4bde242da0c397292be) |
| Over-limit request | [`c174a2179de4ace0d6c48e1d55fc8c5ae5a1b7157acf8ad19bb9ac62d1d5a54f`](https://stellar.expert/explorer/testnet/tx/c174a2179de4ace0d6c48e1d55fc8c5ae5a1b7157acf8ad19bb9ac62d1d5a54f) |
| Owner approve | [`995358fc07dbf5ad059d808463ae45b8c7fd9f753a1cdb0c4ef3c3c2c601afab`](https://stellar.expert/explorer/testnet/tx/995358fc07dbf5ad059d808463ae45b8c7fd9f753a1cdb0c4ef3c3c2c601afab) |
| Owner revoke | [`ecda0190f8483809d23b618d243156448e29e73c994748b21276f3396766f8a6`](https://stellar.expert/explorer/testnet/tx/ecda0190f8483809d23b618d243156448e29e73c994748b21276f3396766f8a6) |
| Agent x402 pay | [`1d379422182dfbc801a9d0cf446c99780c80efc543f985ed6ba66f61d9c348c9`](https://stellar.expert/explorer/testnet/tx/1d379422182dfbc801a9d0cf446c99780c80efc543f985ed6ba66f61d9c348c9) |

Blocked payments fail in simulation and are not submitted:

- Agent `pay` of 2 USDC with a 1 USDC per-payment max returned `Error(Contract, #8)` (`NeedsApproval`).
- Agent `pay` after revoke returned `Error(Contract, #4)` (`Revoked`).

## 2026 Stellar features used

- **Smart-account delegated auth.** Leash is a custom contract account. `__check_auth` verifies an owner or agent Ed25519 key and, for the agent, inspects the auth context: only USDC `transfer` from this wallet, to an allowlisted recipient, within the per-payment max, daily cap, and expiry. Owner signatures are unrestricted. This is the Protocol 22+ custom-account model described in the Stellar smart-wallet docs, implemented directly rather than through Smart Account Kit.
- **x402 agent payments.** The demo paid API speaks HTTP 402 with an x402 v2-shaped `accepts` body (`scheme: exact`, `network: stellar:testnet`, USDC SAC, amount, `payTo`). The agent pays, then retries with the settlement transaction hash.
- **OpenZeppelin Stellar Contracts v0.8 / Smart Account Kit** were evaluated. They were not wired in: v0.8 changed the auth digest, and the stock x402 Stellar client signs classic-account auth entries. Leash implements the equivalent policy in Soroban so the agent key never holds the USDC.

## Architecture

```mermaid
flowchart LR
  Owner[Owner key] -->|fund / grant / approve / revoke| Leash[Leash smart account]
  Agent[Agent session key] -->|pay within limits| Leash
  Agent -->|HTTP 402 then retry| API[Paid weather API]
  Leash -->|USDC SAC transfer| Merchant[Allowlisted merchant]
  API -->|verify transfer event| RPC[Soroban testnet RPC]
  Dash[Dashboard] -->|read budget, pending, events| RPC
  Dash -->|Try it yourself sandbox| Leash
  MCP[Leash MCP server] -->|agent pay within limits| Leash
```

Policy lives in the contract:

- daily cap, reset by UTC day (`timestamp / 86400`)
- per-payment max; larger amounts must go through `request_payment`
- recipient allowlist
- expiry
- instant revoke

## How to run

Prerequisites: Node.js 22+, Rust 1.91+, Stellar CLI 30+, `wasm32v1-none`.

One command to start the demo against the already deployed testnet contract:

```sh
./scripts/start.sh
```

That installs JS dependencies, builds the dashboard, starts the paid API on port 4021 and the dashboard on port 4173, and runs the agent once.

If this machine does not have the original demo keys, the dashboard still reads live testnet state. To create a fresh local deployment with new Friendbot accounts:

```sh
node scripts/bootstrap.mjs
./scripts/start.sh
```

Contract tests:

```sh
cargo test -p leash
```

Public sandbox smoke, which creates a fresh testnet instance and does not touch the showcase contract:

```sh
node scripts/sandbox-smoke.mjs
```

MCP demo. An MCP client creates a sandbox, then calls the Leash tools. The owner key is not given to the server:

```sh
npm run mcp:demo
```

Point an MCP client at the server with `mcp/example-config.json`. Replace the placeholder agent secret. The same file also shows Stellar Raven at `https://raven.stellar.org/mcp`. Raven is the hosted Stellar MCP for docs and live ecosystem data. It searches and queries; it does not sign payments. Leash is the spending tool beside it. Stellar Skills, including the Agent Payments skill, are documented at https://developers.stellar.org/docs/build/building-with-ai and https://skills.stellar.org.

A two-minute recording script is in [DEMO.md](DEMO.md).

### Environment variables

No secrets are required to view the dashboard. Optional overrides:

| Variable | Purpose |
| --- | --- |
| `LEASH_OWNER_SECRET` | Owner testnet secret, if not using `.demo/owner.secret` |
| `LEASH_AGENT_SECRET` | Agent testnet secret, if not using `.demo/agent.secret` |
| `LEASH_API_PORT` | Paid API port, default `4021` |
| `LEASH_DASHBOARD_PORT` | Dashboard port, default `4173` |
| `LEASH_API_URL` | Paid API URL used by the agent, default `http://127.0.0.1:4021` |
| `LEASH_DEPLOYMENT` | Deployment JSON for the MCP server, default `.demo/deployment.json` or `deployments/testnet.json` |

`.demo/` is gitignored. Do not commit secret keys.

## What is mocked or unfinished

- The weather API returns deterministic demo weather. The payment and the USDC transfer are real testnet transactions.
- The paid API is an **x402-style** seller. It returns HTTP 402 and verifies the on-chain USDC transfer from the Leash contract. It does **not** settle through the Coinbase or OpenZeppelin x402 facilitators. Those facilitators expect a classic account to sign a USDC `transfer` auth entry, and they require an API key. Wiring a custom `__check_auth` signature into that facilitator path is unfinished.
- Smart Account Kit and OpenZeppelin smart-account WASM are not deployed. Policy is implemented in this contract's `__check_auth` and `pay` paths.
- The showcase panel reads the live Circle USDC deployment. Its approve, reject, grant, and revoke buttons work only on the local demo server, which holds those testnet keys off the page.
- **Try it yourself** deploys a fresh Leash instance and spends testnet XLM through the native Stellar Asset Contract. Circle USDC cannot be minted for every visitor, so the sandbox does not use the showcase USDC balance. The sandbox WASM hash is the already deployed Leash WASM.
- Sandbox keys are generated in the browser and kept in `sessionStorage` for that tab. They are testnet-only. The page rate-limits new sandboxes to 3 per hour, with 45 seconds between starts. Friendbot can still throttle or slow down; the page retries and asks the visitor to try again.
- The MCP server can pay and request approval. It cannot approve, reject, or revoke, because it never loads the owner key.
- Passkeys / WebAuthn are not implemented. Owner and agent sign with Ed25519 testnet keys.
- There is no fee sponsorship relayer. The agent account pays Soroban fees in Friendbot XLM.
- OpenZeppelin Contracts v0.8 and Smart Account Kit are not wired in.

## Judging notes

Working product: contract tests pass; the showcase contract is deployed; fund, grant, agent pay, blocked over-limit, approve, and revoke are recorded above; the agent can pay the 402 API; a visitor can repeat the allowance flow in the dashboard sandbox.

Innovation: a scoped agent session, an x402-style paid API, and an MCP server that can spend only through the same on-chain limits.

Market fit: every agent demo eventually asks for a wallet. Leash is the allowance layer in front of that request.
