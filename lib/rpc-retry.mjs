/**
 * Retry transient Soroban RPC failures with exponential backoff.
 * Contract errors, bad requests, and other permanent failures are not retried.
 */

const TRANSIENT =
  /timeout|timed out|ETIMEDOUT|ESOCKETTIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|fetch failed|network|socket hang up|429|502|503|504|Too Many Requests|Bad Gateway|Service Unavailable|Gateway Timeout/i;

export function isTransientRpcError(err) {
  const message = String(err?.message || err || "");
  if (/Error\(Contract,\s*#\d+\)/.test(message)) return false;
  if (err?.code && /^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ESOCKETTIMEDOUT)$/.test(err.code)) {
    return true;
  }
  const status = Number(err?.response?.status || err?.status || 0);
  if (status === 429 || status === 502 || status === 503 || status === 504) return true;
  return TRANSIENT.test(message);
}

export async function withRpcRetry(fn, { attempts = 4, baseMs = 400, label = "rpc" } = {}) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (!isTransientRpcError(err) || attempt === attempts) throw err;
      const wait = baseMs * 2 ** (attempt - 1);
      console.error(`${label}: transient RPC failure (${String(err?.message || err)}). Retry ${attempt}/${attempts - 1} in ${wait}ms`);
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  throw last;
}
