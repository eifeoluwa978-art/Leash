# Devpost draft: Zyrelyx Global AI Hackathon

Ready-to-paste fields. No usage metrics are claimed.

## Tagline

Leash gives an AI agent a scoped Stellar allowance: daily cap, allowlist, owner approval, and instant revoke, enforced on chain.

## Inspiration

An agent that can call paid APIs still needs a way to pay. Handing it the wallet secret removes the owner's ability to stop a bad or runaway spend. We wanted the agent to hold a session key that can pay only inside limits the owner set, with the chain rejecting anything outside those limits.

## What it does

Leash is a Soroban smart account on Stellar testnet. The owner funds the contract and grants an agent key a session: daily cap, per-payment max, recipient allowlist, and expiry.

The agent can:

- Read the remaining budget.
- Pay an allowlisted recipient inside the per-payment max and daily cap.
- Open an approval request when a payment is larger than the per-payment max.

The owner can approve or reject that request, or revoke the session immediately. After revoke, the agent cannot pay.

An MCP server exposes `get_budget`, `pay`, `request_approval`, and `list_payments`. It loads only the agent key. A paid weather API returns HTTP 402 until it verifies an on-chain transfer from the Leash contract to the merchant. The dashboard shows the live showcase contract, and a visitor can run the same allowance flow in a browser sandbox without installing a wallet.

This repository does not include a hosted language model. The agent side is a tool server any MCP client can call. The recorded demo client is a script, so each tool input and contract result can be checked.

## How we built it

- Soroban contract in Rust. `pay` and `request_payment` require the agent account. `__check_auth` lets the contract act as a custom account: an owner signature is unrestricted, and an agent signature is accepted only for a policy-matching token transfer or this contract's `pay`.
- Policy state is on chain: session, allowlist, daily spend keyed by UTC day, and pending approval requests.
- Node.js MCP server and a scripted MCP client. Tool failures return typed codes such as `NeedsApproval`, `Revoked`, `OverDailyCap`, `NotAllowlisted`, and `Expired`.
- Transient Soroban RPC failures retry with exponential backoff. Contract rejections are not retried.
- x402-style paid API that checks the settlement transaction on Soroban RPC before returning the paid response, and rejects a reused payment hash for the life of that process.
- React dashboard published at the live demo. The showcase reads Circle USDC on Stellar testnet. The public sandbox deploys a fresh Leash instance and spends testnet XLM, because Circle USDC cannot be minted for every visitor.
- Contract tests cover pay, allowlist, daily cap, expiry, revoke, approval, and the agent `__check_auth` path.

## Challenges we ran into

- A custom `__check_auth` signature does not plug straight into the stock x402 Stellar facilitators, which expect a classic account to sign the token transfer. The demo seller verifies the Leash transfer itself and is labeled x402-style for that reason.
- Circle's public USDC faucet is a browser form, so the showcase USDC was bought on the testnet DEX after opening a trustline.
- The published dashboard is static. It has to read public testnet state and must not depend on the local demo server.
- Friendbot can be slow. Sandbox setup retries, and the page rate-limits new sandboxes.
- The owner key and the agent key have to stay separated in every client. The MCP server is written so it never loads the owner key, which also means it cannot approve its own over-limit request.

## Accomplishments we're proud of

- The spending limits are enforced by the contract, including the agent `__check_auth` path, and covered by contract tests.
- A real MCP run is published with tool inputs, a `NeedsApproval` result, and testnet transaction hashes: [docs/agent-trace.md](https://github.com/eifeoluwa978-art/leash/blob/main/docs/agent-trace.md).
- The live dashboard lets a visitor grant, pay, hit the over-limit path, approve, and revoke on a fresh testnet instance.
- The showcase contract is deployed and readable on Stellar testnet.

## What we learned

An agent tool is only as safe as the check that still runs when the tool caller is wrong or compromised. Putting the cap, allowlist, expiry, and revoke in the contract means the MCP server can be a thin signer. Typed tool errors matter because the next step is different for `NeedsApproval` than for `Revoked`. A payment hash also has to be bound to the expected transfer, and a reused hash has to be rejected, or a 402 flow can be replayed.

## What's next

- Settle through a facilitator path that can carry the custom-account signature, or keep the direct Leash settlement and document that boundary.
- Persist paid-API receipts so a process restart cannot forget a used hash.
- Add passkeys for the owner, and a fee-sponsorship option so the agent account does not need its own XLM for fees.
- Connect a real MCP-capable model to the same tools and publish that model trace beside the scripted trace.

## Built with

Stellar, Soroban, Rust, JavaScript, Node.js, React, Vite, Model Context Protocol, Stellar SDK, Circle USDC, Friendbot

## Links

- Live app: https://leash-e2ac.apps.grok.bot
- Source: https://github.com/eifeoluwa978-art/leash
- Architecture and setup: https://github.com/eifeoluwa978-art/leash/blob/main/ARCHITECTURE.md
- Agent trace: https://github.com/eifeoluwa978-art/leash/blob/main/docs/agent-trace.md
- Showcase contract: https://stellar.expert/explorer/testnet/contract/CDKE4OPJ6MMXM2QGGV4QMAXLVCTWJ3GHNNMVPY2OUUK7Y2XID2OCKVGV

## Submission notes

The hackathon asks for a technical walkthrough video. The recording outline is in [DEMO.md](https://github.com/eifeoluwa978-art/leash/blob/main/DEMO.md). This draft does not include a video URL.
