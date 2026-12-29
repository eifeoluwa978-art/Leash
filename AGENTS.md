# Agent instructions

Leash is a Stellar smart-account allowance wallet for AI agents. The Soroban contract lives in `contracts/leash`. The paid API, agent script, and dashboard are Node apps.

## Run the demo

Prerequisites: Node.js 22+, and for a fresh deploy also Rust 1.91+, Stellar CLI 30+, and the `wasm32v1-none` target.

One command:

```sh
./scripts/start.sh
```

This installs JS dependencies, builds the dashboard, starts:

- paid weather API: http://127.0.0.1:4021/weather
- dashboard: http://127.0.0.1:4173

and runs `node agent/run.mjs` once.

If `.demo/` secrets are missing, the dashboard still reads the public testnet deployment in `deployments/testnet.json`. To create a new local deployment:

```sh
node scripts/bootstrap.mjs
./scripts/start.sh
```

## Contract

```sh
cargo test -p leash
stellar contract build --package leash
```

Do not build the contract with plain `cargo build --target wasm32v1-none`. Use `stellar contract build`.

## Layout

- `contracts/leash/src/lib.rs` — smart account, policy, `__check_auth`
- `contracts/leash/src/test.rs` — unit tests
- `api/server.mjs` — x402-style HTTP 402 weather API
- `agent/run.mjs` — agent that pays the API through Leash
- `dashboard/` — React dashboard, including the public Try-it-yourself sandbox
- `mcp/` — MCP server, example client config, and `npm run mcp:demo`
- `deployments/testnet.json` — public contract IDs and recorded hashes
- `.demo/` — local secrets, gitignored
- `DEMO.md` — two-minute walkthrough

Sandbox smoke: `node scripts/sandbox-smoke.mjs`. MCP demo: `npm run mcp:demo`. Neither command rewrites `deployments/testnet.json`.

## Further reading

- https://developers.stellar.org/docs/build/guides/contract-accounts
- https://developers.stellar.org/docs/build/agentic-payments/x402
- https://developers.stellar.org/docs/build/building-with-ai
- https://raven.stellar.org/mcp
