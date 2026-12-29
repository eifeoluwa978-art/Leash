# Architecture

Leash is a spending guardrail for an agent. The owner funds a Soroban smart account. The agent receives a separate session key and can pay only inside a daily cap, a per-payment max, a recipient allowlist, and an expiry. A larger payment becomes a pending request. The owner approves, rejects, or revokes. The contract enforces the policy. The MCP server, paid API, and dashboard do not.

This repository does not host a language model. An MCP client, including a model that can call tools, uses the same four tools. The recorded run in [docs/agent-trace.md](docs/agent-trace.md) is a scripted MCP client, so the tool inputs and on-chain results can be inspected without a model transcript.

- Live dashboard: https://leash-e2ac.apps.grok.bot
- Source: https://github.com/eifeoluwa978-art/leash
- Showcase contract: [`CDKE4OPJ6MMXM2QGGV4QMAXLVCTWJ3GHNNMVPY2OUUK7Y2XID2OCKVGV`](https://stellar.expert/explorer/testnet/contract/CDKE4OPJ6MMXM2QGGV4QMAXLVCTWJ3GHNNMVPY2OUUK7Y2XID2OCKVGV)
- Agent trace: [docs/agent-trace.md](docs/agent-trace.md)

## Components

```mermaid
flowchart LR
  Owner[Owner key]
  Agent[Agent or LLM client]
  MCP[Leash MCP server]
  API[x402-style paid API]
  Dash[Dashboard]
  Leash[Soroban Leash contract]
  Auth["__check_auth"]
  Token[SEP-41 token SAC]
  RPC[Soroban testnet RPC]

  Owner -->|fund, grant, approve, reject, revoke| Leash
  Agent -->|get_budget, pay, request_approval, list_payments| MCP
  MCP -->|agent key signs pay and request_payment| Leash
  Agent -->|HTTP 402, then retry with tx hash| API
  API -->|verify transfer event| RPC
  Dash -->|read budget, pending requests, events| RPC
  Leash --> Auth
  Leash -->|transfer| Token
  MCP --> RPC
  Dash --> RPC
```

| Component | Role | Key it holds |
| --- | --- | --- |
| Owner | Funds the wallet, grants the session, sets the allowlist, approves or rejects requests, withdraws, revokes. | Owner secret. Never given to the MCP server. |
| Agent or LLM client | Decides when to read the budget, pay, or ask for approval. | None of the Leash keys, if it only talks to MCP. |
| MCP server (`mcp/server.mjs`) | Exposes `get_budget`, `pay`, `request_approval`, and `list_payments`. | Agent secret only. |
| x402-style paid API (`api/server.mjs`) | Returns HTTP 402 until it sees a successful token transfer from the Leash contract to the merchant. | None. It reads public chain data. |
| Dashboard | Shows the showcase budget and history. The local demo server can sign owner actions. The published site is static and reads testnet. | Browser sandbox keys stay in `sessionStorage` for that tab. Showcase owner keys stay on the local demo server. |
| Leash contract | Stores the session, allowlist, daily spend, and approval requests. `__check_auth` limits what an agent signature can authorize. | Owner public key and agent public key. |
| Token SAC | Moves the session asset. Showcase uses Circle USDC. The public sandbox uses native testnet XLM because USDC cannot be minted for every visitor. | The Leash contract address is the token holder. |

## Two authorization paths

`pay` and `request_payment` use the agent's classic account: the contract calls `session.agent.require_auth()`.

`__check_auth` is the smart-account path. A caller can ask the Leash contract address itself to authorize a token `transfer`. The owner signature, role 0, is accepted for any auth context. The agent signature, role 1, is accepted only when every context is either this contract's `pay` or a `transfer` of the configured token from this wallet to an allowlisted recipient, within the per-payment max, daily cap, and expiry. Any other contract call, a muxed destination, or an empty context list returns `PolicyViolation`.

The MCP `pay` tool uses the classic agent path. The policy checks are the same `check_agent_spend` rules.

## Agent tool call

The sequence below is the path recorded in [docs/agent-trace.md](docs/agent-trace.md). Amounts in that run are sandbox stroops: 0.5 XLM pay, 0.1 XLM API price, 2.5 XLM over-limit request.

```mermaid
sequenceDiagram
  participant Client as Agent or LLM client
  participant MCP as MCP server
  participant API as Paid API
  participant RPC as Soroban RPC
  participant Leash as Leash contract
  participant Owner as Owner

  Client->>MCP: get_budget()
  MCP->>RPC: simulate get_budget
  RPC->>Leash: read balance, cap, spent today, expiry, revoked
  Leash-->>MCP: budget
  MCP-->>Client: remaining today and session active

  Client->>API: GET /weather
  API-->>Client: HTTP 402 price, asset, payTo

  Client->>MCP: pay(to, amount)
  MCP->>RPC: prepare and submit Leash.pay
  RPC->>Leash: agent require_auth, allowlist, per-tx max, daily cap, expiry
  Leash-->>RPC: transfer to merchant
  RPC-->>MCP: transaction hash
  MCP-->>Client: hash and explorer link

  Client->>API: GET /weather with payment-signature hash
  API->>RPC: getTransaction
  RPC-->>API: transfer event from Leash to merchant
  API-->>Client: HTTP 200 paid response

  Client->>MCP: pay(amount above per-payment max)
  MCP->>RPC: simulate Leash.pay
  RPC->>Leash: check_agent_spend
  Leash-->>RPC: NeedsApproval
  RPC-->>MCP: simulation failed, not submitted
  MCP-->>Client: code NeedsApproval

  Client->>MCP: request_approval(to, amount)
  MCP->>RPC: submit request_payment
  RPC->>Leash: store pending request, funds stay put
  Leash-->>MCP: request id and hash
  MCP-->>Client: pending request

  Owner->>Leash: approve(request id)
  Leash->>Leash: session active, allowlist, daily cap
  Leash-->>Owner: transfer and mark approved
```

`get_budget` is a simulation. It does not submit a transaction. `pay` above the per-payment max fails in simulation, so there is no failed transaction hash for that step. The trace records the typed MCP error instead.

## State model

Contract state lives in Soroban instance storage:

| Key | Contents |
| --- | --- |
| `Owner`, `OwnerKey` | Owner account and the Ed25519 key `__check_auth` verifies for role 0. |
| `Token` | SAC address the wallet holds and pays. |
| `Session` | Agent account, agent key, daily cap, per-payment max, expiry, revoked flag, `spent_today`, and `day`. |
| `Allowlist` | Recipients the agent may pay. |
| `NextRequestId`, `Request(id)`, `PendingIds` | Approval requests and the pending id list. |

Session rules:

- One session record is stored. `grant` replaces it only when the previous session is revoked or expired. An active session returns `SessionActive`.
- The daily window is `ledger timestamp / 86400`. On the next UTC day, `spent_today` resets to 0. `get_budget` and `get_session` apply that reset in the returned view. The stored `spent_today` is rewritten on the next successful agent spend or approval.
- `remaining_today` is `daily_cap - spent_today`, floored at 0.
- A payment at or below `per_tx_max` can settle in `pay` if the other checks pass. A larger payment must use `request_payment`. `request_payment` rejects an amount at or below `per_tx_max`.
- `request_payment` does not increase `spent_today` and does not move funds. `approve` adds the request amount to `spent_today` and then transfers. If that would exceed the daily cap, approval fails and the request stays pending.
- `revoke` sets `revoked`. Later `pay`, `request_payment`, and `approve` fail with `Revoked`. Pending requests stay pending until the owner rejects them. They cannot be approved after revoke.
- `reject` is allowed after revoke. It moves no funds.

Off-chain state:

- The browser sandbox stores the generated owner, agent, and merchant secrets in `sessionStorage` under `leash.sandbox.v1`. A start counter in `localStorage` limits new sandboxes to 3 per hour, with 45 seconds between starts.
- The paid API keeps accepted payment hashes in a process-local set. A restart forgets that set. The chain transfer itself is not replayable as a new payment; the API check is what stops the same hash from unlocking a second response.
- MCP tool results are not a memory store. The budget, pending requests, and payment history are read back from the contract and its events.

## Failure and guardrails

| Case | What happens | Where it is enforced |
| --- | --- | --- |
| Over daily cap | `pay` or `approve` returns contract error 7, `DailyCapExceeded`. The MCP server reports `OverDailyCap`. Funds do not move. | Leash `check_agent_spend` and `approve`. |
| Recipient not allowlisted | `pay`, `request_payment`, and `approve` return error 6, `NotAllowlisted`. | Leash allowlist check. |
| Session expired | Agent calls return error 5, `Expired`, when ledger time is at or after `expiry`. | Leash `require_active`. |
| Session revoked | Agent calls and `approve` return error 4, `Revoked`. | Leash `require_active`. Owner `revoke` requires the owner account. |
| Above per-payment max | `pay` returns error 8, `NeedsApproval`, during simulation. The MCP server reports `NeedsApproval` and tells the client to call `request_approval`. | Leash `check_agent_spend`. |
| RPC timeout or failure | The client retries transient RPC errors up to 4 times with exponential backoff: 400 ms, 800 ms, 1600 ms. Contract errors are not retried. If confirmation still fails, the MCP server reports `RpcTimeout` or `RpcFailure`. A timeout is not treated as a successful payment. | `lib/rpc-retry.mjs`, dashboard RPC reads, and the paid API `getTransaction` call. |
| Insufficient balance | The token transfer fails if the wallet cannot cover the amount. Leash does not keep a separate balance check before the transfer. | Token SAC, during `transfer`. |
| Replay | A Stellar account sequence number stops the same signed transaction from applying twice. The paid API rejects a payment hash it already accepted, with HTTP 402 and reason `payment already used`. That used-hash set lasts only for the API process. | Stellar protocol, plus the paid API. |
| Agent tries an owner action | `approve`, `reject`, `revoke`, `grant`, `withdraw`, and `set_allowlist` require the owner account. The MCP server has no owner secret, so it cannot submit those calls. | Leash `require_auth` on the owner, and MCP key loading. |
| Agent `__check_auth` outside policy | A transfer to a stranger, an amount above the per-payment max, a call to another contract, or a bad signature fails auth. | Leash `__check_auth`. |

MCP errors are JSON with `ok: false`, a stable `code`, a message, and the raw detail. Codes taken from the contract are `NeedsApproval`, `Revoked`, `OverDailyCap`, `NotAllowlisted`, and `Expired`. Contract error 7 is named `DailyCapExceeded` in the Rust enum and `OverDailyCap` in the MCP result.

## Security

The owner key and the agent key are different Ed25519 keys.

- The owner account authorizes funding, grant, allowlist changes, approval, rejection, withdrawal, and revoke.
- The agent account authorizes `pay` and `request_payment` only.
- The MCP server loads `LEASH_AGENT_SECRET` or `.demo/agent.secret`. It does not load the owner secret.
- A stolen agent key can spend only inside the current session policy, until the owner revokes or the session expires. It cannot withdraw the wallet, change the allowlist, or approve its own over-limit request.
- `__check_auth` binds an agent signature to the inspected auth context. A valid agent signature is not enough to authorize an arbitrary contract call.
- Showcase secrets stay in the gitignored `.demo/` directory or in environment variables. They are not committed.
- The published dashboard does not receive showcase owner or agent secrets. Visitor sandbox keys are testnet-only and stay in that browser tab.

## What is not in this design

- No hosted model, planner, or long-term agent memory.
- The paid API is x402-style HTTP 402. It does not settle through the Coinbase or OpenZeppelin facilitators.
- The weather response is deterministic demo data. The token transfer is a real testnet transaction.
- Passkeys, fee sponsorship, and Smart Account Kit are not implemented.
- The used-payment set in the API is in memory, not a database.

## Setup

Prerequisites: Node.js 22+, and for contract tests Rust 1.91+.

```sh
./scripts/start.sh
```

That builds the dashboard, starts the paid API on port 4021 and the local dashboard on port 4173, and runs the agent once against the showcase deployment when the local demo keys are present.

```sh
cargo test -p leash
npm run mcp:demo
```

`npm run mcp:demo` creates a fresh testnet sandbox, runs the MCP tools, exercises the 402 flow, has the demo client approve the over-limit request with the owner key, and rewrites `docs/agent-trace.md`. The MCP server process still receives only the agent secret.

Point an MCP client at `mcp/example-config.json`. Replace the placeholder agent secret. Do not put the owner secret in that config.
