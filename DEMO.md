# Two-minute demo

Record this against the published dashboard, or locally at http://127.0.0.1:4173 after `./scripts/start.sh`.

## 0:00 — The problem

Leash is an allowance wallet for an AI agent. The owner funds a Stellar smart account. The agent can spend only inside a daily cap, a per-payment max, and an allowlist. The owner can approve a larger payment or revoke the session immediately.

## 0:20 — Live showcase

Open the dashboard. The showcase reads the deployed Circle USDC contract on Stellar testnet:

`CDKE4OPJ6MMXM2QGGV4QMAXLVCTWJ3GHNNMVPY2OUUK7Y2XID2OCKVGV`

Point at budget left today, the agent session, and a recent transaction link on stellar.expert.

## 0:40 — Try it yourself

Click **Start sandbox**. No wallet extension is required. The page creates testnet owner, agent, and merchant keys in the browser, funds them with Friendbot, deploys a fresh Leash instance from the published WASM, and funds that wallet with 20 testnet XLM.

Then:

1. **Grant session** — 10 XLM daily cap, 1 XLM per payment, merchant on the allowlist.
2. **Agent pays 0.5** — spent today moves, and the transaction link opens on stellar.expert.
3. **Try 2.5 XLM** — the contract blocks the payment (`NeedsApproval`), then opens an owner request.
4. **Approve** — the 2.5 XLM payment settles.
5. **Revoke now**, then **Agent pays 0.5** again — the contract blocks the payment (`Revoked`).

## 1:40 — Agent tooling

In a terminal:

```sh
npm run mcp:demo
```

An MCP client calls `get_budget`, `pay`, and `request_approval`. The run also pays a local HTTP 402 API and retries with the transaction hash. The 2.5 payment is refused by the contract with `NeedsApproval`. The owner key is not loaded by the MCP server. The sanitized transcript is [docs/agent-trace.md](docs/agent-trace.md).

## 1:55 — Close

The agent never holds the wallet. Policy is enforced on chain, and every successful step has a testnet transaction.
