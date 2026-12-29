# Agent trace

This is a real run of the Leash MCP demo on Stellar testnet. It is not a mock transcript.
Secret keys are omitted. Public account and contract addresses, tool inputs, contract results, and transaction hashes are included so a judge can open each step on stellar.expert.

- Recorded at: 2026-12-29T15:30:27.895Z
- Client: `leash-demo-agent`
- MCP server: `mcp/server.mjs` (agent key only; owner key is not loaded)
- Sandbox contract: [`CDOTXWT23CXP432DAKQQB236FE5O7SEYMHXELGOKXJWUJ4MMDCGQF36W`](https://stellar.expert/explorer/testnet/contract/CDOTXWT23CXP432DAKQQB236FE5O7SEYMHXELGOKXJWUJ4MMDCGQF36W)
- Asset: testnet XLM via native SAC. The public sandbox spends testnet XLM through the native Stellar Asset Contract. The showcase deployment uses Circle USDC.
- Policy: daily cap 100000000 stroops, per-payment max 10000000 stroops.
- Reproduce: `npm run mcp:demo`

The MCP client in this demo is a script, not a hosted language model. Any MCP client can call the same tools. The contract still decides whether a payment settles.

## Setup

- Deploy Leash: [`de9631cc15baa3030181db683101de87c0297d2819bc8015a426af4a76fb4628`](https://stellar.expert/explorer/testnet/tx/de9631cc15baa3030181db683101de87c0297d2819bc8015a426af4a76fb4628)
- Fund wallet: [`4d58b9a762dcd6da95755c5dcd6c9fdbedcc4f6ce8fcf308ffd670cc244f0546`](https://stellar.expert/explorer/testnet/tx/4d58b9a762dcd6da95755c5dcd6c9fdbedcc4f6ce8fcf308ffd670cc244f0546)
- Grant agent session: [`29c593083b79321ab2a84cbfa6915f07721ef0311bd122d9559272c9ca037582`](https://stellar.expert/explorer/testnet/tx/29c593083b79321ab2a84cbfa6915f07721ef0311bd122d9559272c9ca037582)

## Tool calls

### get_budget

- Actor: MCP client → MCP server → Soroban RPC simulate get_budget
- Tool: `get_budget`
- Input:

```json
{}
```

- Result: ok

```json
{
  "contract": "CDOTXWT23CXP432DAKQQB236FE5O7SEYMHXELGOKXJWUJ4MMDCGQF36W",
  "asset": "XLM",
  "budget": {
    "active": true,
    "balance": "200000000",
    "daily_cap": "100000000",
    "expiry": "1798730997",
    "per_tx_max": "10000000",
    "remaining_today": "100000000",
    "revoked": false,
    "spent_today": "0"
  },
  "remaining_today_display": "10.00"
}
```

### pay within limits

- Actor: MCP client → MCP server → Leash.pay signed by the agent key
- Tool: `pay`
- Input:

```json
{
  "amount": "5000000"
}
```

- Result: ok
- Transaction: [`d0f3118942759b042681d9a7316d2f001f310fa1d76f182ac614a41deefb616f`](https://stellar.expert/explorer/testnet/tx/d0f3118942759b042681d9a7316d2f001f310fa1d76f182ac614a41deefb616f)

```json
{
  "hash": "d0f3118942759b042681d9a7316d2f001f310fa1d76f182ac614a41deefb616f",
  "explorer": "https://stellar.expert/explorer/testnet/tx/d0f3118942759b042681d9a7316d2f001f310fa1d76f182ac614a41deefb616f",
  "to": "GD3IVQIQWJHQWXFBFI4YEAQD7X2MUWE2XVOORIAIX6V6I6HPICY4XEEP",
  "amount": "5000000"
}
```

### Paid API returns HTTP 402

- Actor: MCP client → x402-style paid API
- HTTP: `GET /weather?city=Lisbon` → 402
- Result: ok
- Note: No payment hash was sent. The API returns the price and payTo address. Weather is not released yet.

```json
{
  "x402Version": 2,
  "error": "PAYMENT-REQUIRED",
  "accepts": [
    {
      "scheme": "exact",
      "network": "stellar:testnet",
      "amount": "1000000",
      "asset": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
      "payTo": "GD3IVQIQWJHQWXFBFI4YEAQD7X2MUWE2XVOORIAIX6V6I6HPICY4XEEP",
      "maxTimeoutSeconds": 60,
      "extra": {
        "areFeesSponsored": false,
        "leash": "CDOTXWT23CXP432DAKQQB236FE5O7SEYMHXELGOKXJWUJ4MMDCGQF36W",
        "settlement": "leash.pay",
        "note": "Pay by invoking Leash.pay from the agent session. This seller verifies the on-chain XLM transfer. It is an x402-style HTTP 402 flow, not a Coinbase or OpenZeppelin facilitator settlement."
      }
    }
  ],
  "resource": "/weather?city=Lisbon"
}
```

### pay the 402 price

- Actor: MCP client → MCP server → Leash.pay signed by the agent key
- Tool: `pay`
- Input:

```json
{
  "to": "GD3IVQIQWJHQWXFBFI4YEAQD7X2MUWE2XVOORIAIX6V6I6HPICY4XEEP",
  "amount": "1000000"
}
```

- Result: ok
- Transaction: [`c6ceb271c12e96c8fb8f2362ca6bb93f184c4df88209c544f667774c838dc5fd`](https://stellar.expert/explorer/testnet/tx/c6ceb271c12e96c8fb8f2362ca6bb93f184c4df88209c544f667774c838dc5fd)

```json
{
  "hash": "c6ceb271c12e96c8fb8f2362ca6bb93f184c4df88209c544f667774c838dc5fd",
  "explorer": "https://stellar.expert/explorer/testnet/tx/c6ceb271c12e96c8fb8f2362ca6bb93f184c4df88209c544f667774c838dc5fd",
  "to": "GD3IVQIQWJHQWXFBFI4YEAQD7X2MUWE2XVOORIAIX6V6I6HPICY4XEEP",
  "amount": "1000000"
}
```

### Retry the paid API with the transaction hash

- Actor: MCP client → x402-style paid API → Soroban RPC getTransaction
- HTTP: `GET /weather?city=Lisbon` → 200
- Result: ok
- Transaction: [`c6ceb271c12e96c8fb8f2362ca6bb93f184c4df88209c544f667774c838dc5fd`](https://stellar.expert/explorer/testnet/tx/c6ceb271c12e96c8fb8f2362ca6bb93f184c4df88209c544f667774c838dc5fd)
- Note: The API accepts the request only after it finds a successful transfer from this Leash contract to the merchant for at least the quoted price.

```json
{
  "city": "Lisbon",
  "temperatureC": 19,
  "conditions": "light rain",
  "source": "Leash demo weather (paid)",
  "paidWith": "XLM on Stellar testnet via Leash"
}
```

### Replay the same payment hash

- Actor: MCP client → x402-style paid API
- HTTP: `GET /weather?city=Lisbon` → 402
- Result: error
- Transaction: [`c6ceb271c12e96c8fb8f2362ca6bb93f184c4df88209c544f667774c838dc5fd`](https://stellar.expert/explorer/testnet/tx/c6ceb271c12e96c8fb8f2362ca6bb93f184c4df88209c544f667774c838dc5fd)
- Note: The API keeps used hashes in memory for this process and rejects a second use.

```json
{
  "status": 402,
  "reason": "payment already used"
}
```

### pay above the per-payment max

- Actor: MCP client → MCP server → Leash.pay simulation
- Tool: `pay`
- Input:

```json
{
  "amount": "25000000"
}
```

- Result: error
- Note: The contract returns NeedsApproval. The transaction is not submitted, and funds do not move.

```json
{
  "ok": false,
  "code": "NeedsApproval",
  "contractError": 8,
  "contractErrorName": "NeedsApproval",
  "message": "This payment is above the per-payment max. Funds did not move. Call request_approval so the owner can approve or reject it.",
  "enforcedBy": "Leash contract",
  "detail": "HostError: Error(Contract, #8)"
}
```

### request_approval

- Actor: MCP client → MCP server → Leash.request_payment signed by the agent key
- Tool: `request_approval`
- Input:

```json
{
  "amount": "25000000"
}
```

- Result: ok
- Transaction: [`421ec67f826d92d39ec99562637b1f4f52570ca249760a4ed713e183da253aa5`](https://stellar.expert/explorer/testnet/tx/421ec67f826d92d39ec99562637b1f4f52570ca249760a4ed713e183da253aa5)
- Note: Funds stay in the wallet until the owner approves.

```json
{
  "hash": "421ec67f826d92d39ec99562637b1f4f52570ca249760a4ed713e183da253aa5",
  "request_id": "1",
  "explorer": "https://stellar.expert/explorer/testnet/tx/421ec67f826d92d39ec99562637b1f4f52570ca249760a4ed713e183da253aa5",
  "to": "GD3IVQIQWJHQWXFBFI4YEAQD7X2MUWE2XVOORIAIX6V6I6HPICY4XEEP",
  "amount": "25000000"
}
```

### Owner approve

- Actor: Demo client holding the owner key. The MCP server never receives this key.
- Input:

```json
{
  "id": "1"
}
```

- Result: ok
- Transaction: [`4666ad31626ff5ec1d8878c864505e186afcc8a184cd908524b8a874174109fc`](https://stellar.expert/explorer/testnet/tx/4666ad31626ff5ec1d8878c864505e186afcc8a184cd908524b8a874174109fc)
- Note: approve checks the session, allowlist, and daily cap, then transfers the requested amount.

```json
{
  "hash": "4666ad31626ff5ec1d8878c864505e186afcc8a184cd908524b8a874174109fc",
  "explorer": "https://stellar.expert/explorer/testnet/tx/4666ad31626ff5ec1d8878c864505e186afcc8a184cd908524b8a874174109fc",
  "request_id": "1"
}
```

### get_budget after settlement

- Actor: MCP client → MCP server → Soroban RPC simulate get_budget
- Tool: `get_budget`
- Input:

```json
{}
```

- Result: ok

```json
{
  "contract": "CDOTXWT23CXP432DAKQQB236FE5O7SEYMHXELGOKXJWUJ4MMDCGQF36W",
  "asset": "XLM",
  "budget": {
    "active": true,
    "balance": "169000000",
    "daily_cap": "100000000",
    "expiry": "1798730997",
    "per_tx_max": "10000000",
    "remaining_today": "69000000",
    "revoked": false,
    "spent_today": "31000000"
  },
  "remaining_today_display": "6.90"
}
```

### list_payments

- Actor: MCP client → MCP server → Soroban RPC getEvents
- Tool: `list_payments`
- Input:

```json
{
  "limit": 8
}
```

- Result: ok

```json
{
  "contract": "CDOTXWT23CXP432DAKQQB236FE5O7SEYMHXELGOKXJWUJ4MMDCGQF36W",
  "payments": [
    {
      "kind": "approved",
      "txHash": "4666ad31626ff5ec1d8878c864505e186afcc8a184cd908524b8a874174109fc",
      "explorer": "https://stellar.expert/explorer/testnet/tx/4666ad31626ff5ec1d8878c864505e186afcc8a184cd908524b8a874174109fc",
      "ledger": 6506913,
      "value": {
        "amount": "25000000",
        "to": "GD3IVQIQWJHQWXFBFI4YEAQD7X2MUWE2XVOORIAIX6V6I6HPICY4XEEP"
      }
    },
    {
      "kind": "requested",
      "txHash": "421ec67f826d92d39ec99562637b1f4f52570ca249760a4ed713e183da253aa5",
      "explorer": "https://stellar.expert/explorer/testnet/tx/421ec67f826d92d39ec99562637b1f4f52570ca249760a4ed713e183da253aa5",
      "ledger": 6506911,
      "value": {
        "amount": "25000000",
        "to": "GD3IVQIQWJHQWXFBFI4YEAQD7X2MUWE2XVOORIAIX6V6I6HPICY4XEEP"
      }
    },
    {
      "kind": "paid",
      "txHash": "c6ceb271c12e96c8fb8f2362ca6bb93f184c4df88209c544f667774c838dc5fd",
      "explorer": "https://stellar.expert/explorer/testnet/tx/c6ceb271c12e96c8fb8f2362ca6bb93f184c4df88209c544f667774c838dc5fd",
      "ledger": 6506910,
      "value": {
        "amount": "1000000",
        "spent_today": "6000000"
      }
    },
    {
      "kind": "paid",
      "txHash": "d0f3118942759b042681d9a7316d2f001f310fa1d76f182ac614a41deefb616f",
      "explorer": "https://stellar.expert/explorer/testnet/tx/d0f3118942759b042681d9a7316d2f001f310fa1d76f182ac614a41deefb616f",
      "ledger": 6506909,
      "value": {
        "amount": "5000000",
        "spent_today": "5000000"
      }
    }
  ]
}
```

## What this trace shows

1. `get_budget` reads the live session before any spend.
2. `pay` settles an allowlisted payment inside the per-payment max.
3. The paid API returns HTTP 402, the agent pays, and the retry with the transaction hash returns HTTP 200.
4. A second use of the same payment hash is rejected.
5. `pay` above the per-payment max returns `NeedsApproval` and does not move funds.
6. `request_approval` opens a pending request. The owner, outside the MCP server, approves it and the payment settles.
