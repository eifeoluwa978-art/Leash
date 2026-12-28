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
const PORT = Number(process.env.LEASH_DASHBOARD_PORT || 4173);
const dist = path.join(__dirname, "dist");
const publicDir = path.join(__dirname, "public");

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
  res.writeHead(status, {
    "content-type": type,
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  });
  res.end(payload);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function serveStatic(req, res) {
  const url = new URL(req.url, "http://127.0.0.1");
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") rel = "/index.html";
  const candidates = [
    path.join(dist, rel),
    path.join(publicDir, rel),
    path.join(dist, "index.html"),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      const ext = path.extname(file);
      send(res, 200, fs.readFileSync(file), MIME[ext] || "application/octet-stream");
      return;
    }
  }
  send(res, 404, "not found", "text/plain");
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    send(res, 204, "");
    return;
  }
  const url = new URL(req.url, "http://127.0.0.1");
  try {
    if (url.pathname === "/api/state" && req.method === "GET") {
      const state = await readState();
      send(res, 200, {
        ...state,
        writable: Boolean(loadSecret("owner") && loadSecret("agent")),
      });
      return;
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
    send(res, 500, { error: String(err.message || err) });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Leash dashboard on http://127.0.0.1:${PORT}`);
});
