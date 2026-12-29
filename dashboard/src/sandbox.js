import { createSandbox, publicSandbox } from "./sandbox-core.js";

const SESSION_KEY = "leash.sandbox.v1";
const RATE_KEY = "leash.sandbox.starts";
const MIN_GAP_MS = 45_000;
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 3;

function readStarts() {
  try {
    const raw = JSON.parse(localStorage.getItem(RATE_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((n) => Number.isFinite(n)) : [];
  } catch {
    return [];
  }
}

export function sandboxRateLimit(now = Date.now()) {
  const starts = readStarts().filter((stamp) => now - stamp < WINDOW_MS);
  if (starts.length >= MAX_PER_WINDOW) {
    const waitMs = WINDOW_MS - (now - starts[0]);
    return {
      ok: false,
      message: `This browser already started ${MAX_PER_WINDOW} sandboxes in the last hour. Try again in ${Math.ceil(waitMs / 60000)} min.`,
    };
  }
  const last = starts[starts.length - 1];
  if (last && now - last < MIN_GAP_MS) {
    return {
      ok: false,
      message: `Wait ${Math.ceil((MIN_GAP_MS - (now - last)) / 1000)}s before starting another sandbox.`,
    };
  }
  return { ok: true };
}

function rememberStart(now = Date.now()) {
  const starts = readStarts().filter((stamp) => now - stamp < WINDOW_MS);
  starts.push(now);
  localStorage.setItem(RATE_KEY, JSON.stringify(starts));
}

export function loadSandbox() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const record = JSON.parse(raw);
    if (!record?.contractId || !record?.ownerSecret || !record?.agentSecret) return null;
    return record;
  } catch {
    return null;
  }
}

export function saveSandbox(record) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(record));
}

export function clearSandbox() {
  sessionStorage.removeItem(SESSION_KEY);
}

export async function startSandbox(onProgress) {
  const limit = sandboxRateLimit();
  if (!limit.ok) {
    const err = new Error(limit.message);
    err.code = "RATE_LIMIT";
    throw err;
  }
  const record = await createSandbox(onProgress);
  rememberStart();
  saveSandbox(record);
  return { record, deployment: publicSandbox(record) };
}

export { publicSandbox };
