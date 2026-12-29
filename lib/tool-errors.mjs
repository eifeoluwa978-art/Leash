/**
 * Map Leash contract and RPC failures to stable MCP error codes.
 * Contract enum DailyCapExceeded (#7) is reported as OverDailyCap.
 */

const CONTRACT_ERRORS = {
  1: {
    code: "NotInitialized",
    message: "The Leash contract is not initialized.",
  },
  2: {
    code: "InvalidAmount",
    message: "The amount is invalid for this call.",
  },
  3: {
    code: "NoSession",
    message: "No agent session is granted.",
  },
  4: {
    code: "Revoked",
    message: "The owner revoked the agent session, so the agent cannot pay.",
  },
  5: {
    code: "Expired",
    message: "The agent session has expired, so the agent cannot pay.",
  },
  6: {
    code: "NotAllowlisted",
    message: "The recipient is not on the owner allowlist.",
  },
  7: {
    code: "OverDailyCap",
    message: "This payment would exceed the daily cap. Funds did not move.",
  },
  8: {
    code: "NeedsApproval",
    message: "This payment is above the per-payment max. Funds did not move. Call request_approval so the owner can approve or reject it.",
  },
  9: {
    code: "RequestNotFound",
    message: "That approval request does not exist.",
  },
  10: {
    code: "RequestNotPending",
    message: "That approval request is no longer pending.",
  },
  11: {
    code: "BadSignature",
    message: "The signature does not match the owner or agent key.",
  },
  12: {
    code: "PolicyViolation",
    message: "The agent authorization does not match the Leash spending policy.",
  },
  13: {
    code: "SessionActive",
    message: "An agent session is already active.",
  },
  14: {
    code: "InvalidLimits",
    message: "The session limits are invalid.",
  },
  15: {
    code: "UnknownRole",
    message: "The signature role is not owner or agent.",
  },
};

export function classifyToolError(err) {
  const raw = String(err?.message || err || "unknown error");
  const contract = raw.match(/Error\(Contract,\s*#(\d+)\)/);
  if (contract) {
    const contractError = Number(contract[1]);
    const mapped = CONTRACT_ERRORS[contractError] || {
      code: `ContractError${contractError}`,
      message: `The Leash contract rejected the call with error #${contractError}.`,
    };
    return {
      ok: false,
      code: mapped.code,
      contractError,
      contractErrorName: contractError === 7 ? "DailyCapExceeded" : mapped.code,
      message: mapped.message,
      enforcedBy: "Leash contract",
      detail: raw,
    };
  }

  if (/insufficient|balance is not sufficient|resulting balance is not within/i.test(raw)) {
    return {
      ok: false,
      code: "InsufficientBalance",
      message: "The Leash wallet does not have enough of the session asset to settle this payment.",
      enforcedBy: "token contract",
      detail: raw,
    };
  }

  if (/timeout|timed out/i.test(raw)) {
    return {
      ok: false,
      code: "RpcTimeout",
      message: "Soroban RPC timed out after retries. No successful settlement was confirmed.",
      enforcedBy: "RPC client",
      detail: raw,
    };
  }

  if (/fetch failed|ECONNRESET|ECONNREFUSED|503|502|429|network/i.test(raw)) {
    return {
      ok: false,
      code: "RpcFailure",
      message: "Soroban RPC failed after retries. No successful settlement was confirmed.",
      enforcedBy: "RPC client",
      detail: raw,
    };
  }

  if (/payment already used|already used/i.test(raw)) {
    return {
      ok: false,
      code: "Replay",
      message: "This payment hash was already accepted. The paid API rejects a reused settlement.",
      enforcedBy: "x402-style paid API",
      detail: raw,
    };
  }

  return {
    ok: false,
    code: "ToolError",
    message: raw,
    enforcedBy: "MCP server",
    detail: raw,
  };
}
