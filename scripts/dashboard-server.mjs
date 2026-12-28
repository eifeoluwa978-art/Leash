import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  addr,
  i128,
  invoke,
  loadDeployment,
  loadSecret,
  readState,
  u64,
} from "../lib/leash.mjs";
import { Keypair, StrKey } from "@stellar/stellar-sdk";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dashboardDir = path.resolve(__dirname, "../dashboard");
const PORT = Number(process.env.LEASH_DASHBOARD_PORT || 4173);
const dist = path.join(dashboardDir, "dist");
const publicDir = path.join(dashboardDir, "public");
const MAX_BODY = 4096;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function send(res, status, body, type = "application/json") {
  const payload = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": type });
  res.end(payload);
}

function isLoopback(req) {
  const addr = req.socket.remoteAddress || "";
  return addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) {
      const err = new Error("request body too large");
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function safeFile(root, rel) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, "." + rel);
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
    return null;
  }
  return resolved;
}

function serveStatic(req, res) {
  const url = new URL(req.url, "http://127.0.0.1");
  let rel = decodeURIComponent(url.pathname);
  if (rel.includes("\0") || rel.includes("..")) {
    send(res, 400, "bad path", "text/plain");
    return;
  }
  if (rel === "/") rel = "/index.html";
  const candidates = [safeFile(dist, rel), safeFile(publicDir, rel), safeFile(dist, "/index.html")];
  for (const file of candidates) {
    if (file && fs.existsSync(file) && fs.statSync(file).isFile()) {
      const ext = path.extname(file);
      send(res, 200, fs.readFileSync(file), MIME[ext] || "application/octet-stream");
      return;
    }
  }
  send(res, 404, "not found", "text/plain");
}

function requireLocalWriter(req, res) {
  if (!isLoopback(req)) {
    send(res, 403, { error: "write actions are only available on this machine" });
    return false;
  }
  if (!loadSecret("owner") || !loadSecret("agent")) {
    send(res, 403, { error: "demo keys are not configured" });
    return false;
  }
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  try {
    if (url.pathname === "/api/state" && req.method === "GET") {
      const state = await readState();
      send(res, 200, {
        ...state,
        writable: isLoopback(req) && Boolean(loadSecret("owner") && loadSecret("agent")),
      });
      return;
    }
    if (url.pathname.startsWith("/api/") && req.method === "POST") {
      if (!requireLocalWriter(req, res)) return;
    }
    if (url.pathname === "/api/approve" && req.method === "POST") {
      const { id } = await readBody(req);
      const result = await invoke("approve", [u64(id)], loadSecret("owner"));
      send(res, 200, result);
      return;
    }
    if (url.pathname === "/api/reject" && req.method === "POST") {
      const { id } = await readBody(req);
      const result = await invoke("reject", [u64(id)], loadSecret("owner"));
      send(res, 200, result);
      return;
    }
    if (url.pathname === "/api/revoke" && req.method === "POST") {
      const result = await invoke("revoke", [], loadSecret("owner"));
      send(res, 200, result);
      return;
    }
    if (url.pathname === "/api/pay" && req.method === "POST") {
      const deployment = loadDeployment();
      const amount = deployment.policy.pricePerRequest;
      const result = await invoke(
        "pay",
        [addr(deployment.accounts.merchant), i128(amount)],
        loadSecret("agent"),
      );
      send(res, 200, result);
      return;
    }
    if (url.pathname === "/api/grant" && req.method === "POST") {
      const deployment = loadDeployment();
      const agentSecret = loadSecret("agent");
      const agent = Keypair.fromSecret(agentSecret);
      const agentKey = StrKey.decodeEd25519PublicKey(agent.publicKey());
      const expiry = Math.floor(Date.now() / 1000) + 14 * 86400;
      const { nativeToScVal } = await import("@stellar/stellar-sdk");
      const result = await invoke(
        "grant",
        [
          addr(agent.publicKey()),
          nativeToScVal(agentKey, { type: "bytes" }),
          i128(deployment.policy.dailyCap),
          i128(deployment.policy.perTxMax),
          u64(expiry),
          nativeToScVal([deployment.accounts.merchant], { type: "address" }),
        ],
        loadSecret("owner"),
      );
      send(res, 200, result);
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      send(res, 404, { error: "not found" });
      return;
    }
    serveStatic(req, res);
  } catch (err) {
    send(res, err.status || 500, { error: String(err.message || err) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Leash dashboard on http://127.0.0.1:${PORT}`);
});
